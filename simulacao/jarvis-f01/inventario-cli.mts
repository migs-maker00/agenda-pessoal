import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";

import { entradaAutorizadaDoInventario, HistoricoLocal } from "./historico-local.mts";
import { inventariar } from "./inventario.mts";

const pastaDoHistorico = join(dirname(entradaAutorizadaDoInventario), "historico-f04");

function verificarDiretorioDoHistorico(): string | null {
  const caminhos = [pastaDoHistorico];
  let pasta = pastaDoHistorico;
  while (dirname(pasta) !== pasta) {
    pasta = dirname(pasta);
    caminhos.push(pasta);
  }

  for (const caminho of caminhos.reverse()) {
    const metadados = lstatSync(caminho, { throwIfNoEntry: false });
    if (!metadados) {
      return "Diretório do histórico local ausente.";
    }
    if (!metadados.isDirectory()) {
      return "O caminho do histórico local deve conter apenas diretórios sem links ou junções.";
    }
  }
  return null;
}

export function executar(
  publicarInventarioInicial?: (json: string) => void,
  mostrar: (texto: string) => void = (texto) => process.stdout.write(texto),
): number {
  if (process.argv.length > 2) {
    console.error("Este comando não aceita argumentos.");
    return 2;
  }

  let historico: HistoricoLocal;
  try {
    const impedimento = verificarDiretorioDoHistorico();
    if (impedimento) {
      console.error(impedimento);
      return 1;
    }
    historico = new HistoricoLocal(pastaDoHistorico, publicarInventarioInicial);
  } catch {
    console.error("Histórico local inválido ou inacessível.");
    return 1;
  }

  let consulta: ReturnType<typeof inventariar>;
  try {
    consulta = inventariar(entradaAutorizadaDoInventario, historico);
  } catch (erro) {
    if (publicarInventarioInicial) throw erro;
    console.error("Não foi possível registrar o inventário no histórico local.");
    return 1;
  }

  if (consulta.resultado !== "sucesso") {
    console.error(consulta.motivo);
    return consulta.resultado === "bloqueio" ? 2 : 1;
  }

  const linhas = consulta.arquivos.map(({ nome, destino, motivo }) => `${nome} → ${destino} → ${motivo}`);
  mostrar(linhas.length === 0 ? "Nenhum arquivo elegível.\n" : `${linhas.join("\n")}\n`);
  return 0;
}

if (import.meta.main) process.exitCode = executar();
