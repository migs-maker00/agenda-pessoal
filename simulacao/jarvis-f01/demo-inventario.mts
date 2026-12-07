import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync,
  readFileSync, rmdirSync, unlinkSync, writeSync, type BigIntStats,
} from "node:fs";
import { dirname, join } from "node:path";
import { entradaAutorizadaDoInventario as entrada } from "./historico-local.mts";
import { executar } from "./inventario-cli.mts";

const raiz = dirname(entrada);
const historico = join(raiz, "historico-f04");
const hash = (dados: Buffer) => createHash("sha256").update(dados).digest("hex");
type Artefato = { id: BigIntStats; digest?: string; gravados?: Buffer };
type Barreiras = { aposPreparar?: () => void; antesDePublicar?: () => void };

function conferir(atual: BigIntStats, id: BigIntStats, caminho: string) {
  if (atual.dev !== id.dev || atual.ino !== id.ino || atual.birthtimeNs !== id.birthtimeNs
      || atual.isSymbolicLink() || atual.isDirectory() !== id.isDirectory()) {
    throw new Error(`Identidade alterada; caminho preservado: ${caminho}`);
  }
}

export function demonstrar(barreiras: Barreiras = {}): number {
  if (process.argv.length > 2) {
    console.error("A demonstração não aceita argumentos.");
    return 2;
  }
  const diretorios = new Map<string, BigIntStats>();
  const criados = new Map<string, Artefato>();
  let saida = "";
  let codigo = 1;

  function conferirPais(caminho: string) {
    const pais = [];
    for (let p = dirname(caminho); ; p = dirname(p)) {
      pais.push(p);
      if (p === dirname(p)) break;
    }
    for (const p of pais.reverse()) {
      const atual = lstatSync(p, { bigint: true });
      if (!atual.isDirectory()) throw new Error(`Diretório redirecionado ou inválido: ${p}`);
      const id = diretorios.get(p);
      if (id) conferir(atual, id, p);
      else diretorios.set(p, atual);
    }
  }

  function criarPasta(p: string) {
    conferirPais(p);
    mkdirSync(p); // A reserva é exclusiva, inclusive para a raiz.
    const id = lstatSync(p, { bigint: true });
    if (!id.isDirectory()) throw new Error(`Diretório alterado: ${p}`);
    diretorios.set(p, id);
    criados.set(p, { id });
  }

  function criarArquivo(p: string, texto: string): Artefato {
    conferirPais(p);
    const fd = openSync(p, "wx");
    try {
      const dados = Buffer.from(texto);
      const a: Artefato = { id: fstatSync(fd, { bigint: true }), gravados: dados.subarray(0, 0) };
      criados.set(p, a);
      for (let n = 0; n < dados.length;) {
        const tamanho = writeSync(fd, dados, n, dados.length - n);
        if (!tamanho) throw new Error("Gravação incompleta.");
        n += tamanho;
        a.gravados = dados.subarray(0, n);
      }
      fsyncSync(fd);
      a.digest = hash(dados);
      delete a.gravados;
      return a;
    } finally {
      closeSync(fd);
    }
  }

  function verificarArquivo(p: string, a: Artefato) {
    conferirPais(p);
    conferir(lstatSync(p, { bigint: true }), a.id, p);
    const fd = openSync(p, "r");
    try {
      conferir(fstatSync(fd, { bigint: true }), a.id, p);
      if (hash(readFileSync(fd)) !== (a.digest ?? hash(a.gravados!))) {
        throw new Error(`Conteúdo alterado; arquivo preservado: ${p}`);
      }
    } finally {
      closeSync(fd);
    }
  }

  function remover(p: string, a: Artefato) {
    conferirPais(p);
    conferir(lstatSync(p, { bigint: true }), a.id, p);
    if (a.id.isDirectory()) rmdirSync(p); // Um item inesperado impede a remoção.
    else {
      verificarArquivo(p, a);
      conferir(lstatSync(p, { bigint: true }), a.id, p);
      unlinkSync(p);
    }
    criados.delete(p);
  }

  try {
    criarPasta(raiz);
    criarPasta(entrada);
    criarPasta(historico);
    criarArquivo(join(entrada, "North - roteiro.txt"), "Roteiro fictício.\n");
    criarArquivo(join(entrada, "Jarvis e Nexus.txt"), "Amostra fictícia ambígua.\n");
    barreiras.aposPreparar?.();
    conferirPais(join(entrada, "North - roteiro.txt"));
    conferirPais(join(historico, "historico.json"));
    codigo = executar((json) => {
      const temporario = join(historico, `.${randomUUID()}.tmp`);
      const destino = join(historico, "historico.json");
      const a = criarArquivo(temporario, json);
      barreiras.antesDePublicar?.();
      verificarArquivo(temporario, a);
      linkSync(temporario, destino); // EEXIST preserva até um destino criado no último instante.
      criados.set(destino, a);
      remover(temporario, a);
      verificarArquivo(destino, a);
    }, (texto) => { saida = texto; });
  } catch (erro) {
    console.error(erro instanceof Error ? erro.message : "Falha na demonstração.");
  } finally {
    for (const [p, a] of [...criados].reverse()) {
      try {
        remover(p, a);
      } catch (erro) {
        codigo = 1;
        console.error(`Limpeza incompleta em ${p}:`, erro instanceof Error ? erro.message : erro);
      }
    }
  }
  if (codigo === 0) process.stdout.write(saida);
  return codigo;
}

if (import.meta.main) process.exitCode = demonstrar();
