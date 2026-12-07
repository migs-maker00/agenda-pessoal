import { lstatSync, readdirSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative } from "node:path";

import { entradaAutorizadaDoInventario, type HistoricoLocal } from "./historico-local.mts";

const extensoesDeAtalho = new Set([".appref-ms", ".lnk", ".pif", ".scf", ".url", ".website"]);
const projetos = [
  { destino: "Jarvis", identificadores: ["jarvis", "north"] },
  { destino: "Nexus", identificadores: ["nexus"] },
  { destino: "CriptoLab", identificadores: ["criptolab"] },
] as const;

type ArquivoInventariado = Readonly<{
  nome: string;
  extensao: string;
  destino: (typeof projetos)[number]["destino"] | "Revisar";
  motivo: string;
}>;

type ResultadoDaConsulta =
  | { resultado: "sucesso"; arquivos: readonly ArquivoInventariado[] }
  | { resultado: "bloqueio" | "falha"; motivo: string };

function ancestraisDaEntradaSaoDiretorios(): boolean {
  const caminhos = [entradaAutorizadaDoInventario];
  let pasta = entradaAutorizadaDoInventario;
  while (dirname(pasta) !== pasta) {
    pasta = dirname(pasta);
    caminhos.push(pasta);
  }
  // Verifique os ancestrais antes de acessar qualquer filho deles.
  return caminhos.reverse().every((caminho) => lstatSync(caminho).isDirectory());
}

function sugerirDestino(nome: string, extensao: string): ArquivoInventariado {
  const nomeBase = basename(nome, extname(nome)).normalize("NFKC").toLowerCase();
  const palavras = new Set(nomeBase.split(/[^\p{L}\p{N}]+/u));
  const candidatos = projetos.filter(({ identificadores }) =>
    identificadores.some((identificador) => palavras.has(identificador)),
  );

  if (candidatos.length === 1) {
    const { destino } = candidatos[0];
    return { nome, extensao, destino, motivo: `O nome identifica somente o projeto ${destino}.` };
  }

  const motivo = candidatos.length === 0
    ? "O nome não contém um identificador de projeto."
    : `O nome indica mais de um projeto: ${candidatos.map(({ destino }) => destino).join(", ")}.`;
  return { nome, extensao, destino: "Revisar", motivo };
}

function consultarEntrada(pasta: string): ResultadoDaConsulta {
  if (typeof pasta !== "string" || !isAbsolute(pasta) || relative(entradaAutorizadaDoInventario, pasta) !== "") {
    return { resultado: "bloqueio", motivo: "A pasta está fora da entrada autorizada." };
  }

  try {
    if (!ancestraisDaEntradaSaoDiretorios()) {
      return { resultado: "bloqueio", motivo: "A entrada deve ter um caminho sem links ou junções." };
    }

    const arquivos: ArquivoInventariado[] = [];
    for (const nome of readdirSync(entradaAutorizadaDoInventario).sort()) {
      const extensao = extname(nome).toLowerCase();
      if (extensoesDeAtalho.has(extensao)) {
        continue;
      }
      const metadados = lstatSync(join(entradaAutorizadaDoInventario, nome));
      if (metadados.isFile() && metadados.nlink === 1) {
        arquivos.push(sugerirDestino(nome, extensao));
      }
    }
    return { resultado: "sucesso", arquivos };
  } catch {
    return { resultado: "falha", motivo: "Não foi possível consultar os metadados da entrada autorizada." };
  }
}

export function inventariar(pasta: string, historico: HistoricoLocal): ResultadoDaConsulta {
  const consulta = consultarEntrada(pasta);
  historico.registrarInventario(consulta.resultado);
  return consulta;
}
