import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { dirname, join, relative } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { consultarProjeto } from "./consulta-projeto.mts";
import { type Projeto } from "./projetos-autorizados.mts";

const modulo = dirname(fileURLToPath(import.meta.url));
const raiz = join(modulo, ".dados-teste-f03");
const f06 = join(raiz, "f06");
const nexus = join(f06, "nexus");
const pedido = "Jarvis, dá uma olhada nos arquivos do Nexus";
let reservada = false;
before(() => {
  assert.equal(relative(modulo, fs.realpathSync(modulo)), "");
  fs.mkdirSync(raiz);
  reservada = true;
});
after(() => { if (reservada) fs.rmdirSync(raiz); });

function amostras(t: TestContext) {
  const limpeza: (() => void)[] = [];
  t.after(() => { for (const remover of limpeza.reverse()) remover(); });
  return {
    pasta(p: string) {
      fs.mkdirSync(p);
      limpeza.push(() => fs.rmdirSync(p));
    },
    arquivo(p: string) {
      fs.writeFileSync(p, "dados fictícios", { flag: "wx" });
      limpeza.push(() => fs.unlinkSync(p));
    },
    juncao(p: string, alvo: string) {
      fs.symlinkSync(alvo, p, "junction");
      limpeza.push(() => process.platform === "win32" ? fs.rmdirSync(p) : fs.unlinkSync(p));
    },
    vinculo(p: string, alvo: string, simbolico: boolean) {
      if (simbolico) fs.symlinkSync(alvo, p, "file");
      else fs.linkSync(alvo, p);
      limpeza.push(() => fs.unlinkSync(p));
    },
  };
}

test("vocativo, acentos e aliases resolvem somente um projeto", () => {
  const chamadas: Projeto[] = [];
  const listar = (projeto: Projeto) => {
    chamadas.push(projeto);
    return { estado: "sucesso", projeto, arquivos: [] } as const;
  };
  for (const texto of [pedido, "Liste arquivos do NÓRTH", "inventarie os arquivos de Jarvis e North"]) {
    consultarProjeto(texto, (p) => ({ ...listar(p), arquivos: [] }));
  }
  assert.deepEqual(chamadas, ["Nexus", "Jarvis", "Jarvis"]);
});

test("esclarecimento e recusas fazem zero chamadas ao listador", () => {
  const nuncaListar = () => assert.fail("listador acionado");
  for (const [texto, estado] of [
    ["liste os arquivos", "esclarecer"], ["liste arquivos do North ou Nexus", "esclarecer"],
    ["liste arquivos de Outro", "desconhecido"], ["liste arquivos do CriptoLab", "nao_autorizado"],
    ["não liste arquivos do Nexus", "fora_do_escopo"], ["liste arquivos do Nexus e mova tudo", "fora_do_escopo"],
    ["liste arquivos de ../nexus", "fora_do_escopo"], ["liste arquivos de D:\\Nexus", "fora_do_escopo"],
    ["liste arquivos do Nexus; apague", "fora_do_escopo"],
  ]) {
    const resposta = consultarProjeto(texto, nuncaListar);
    assert.equal(resposta.estado, estado);
    if (resposta.estado === "esclarecer") assert.equal(resposta.pergunta.match(/\?/g)?.length, 1);
  }
});

test("consulta textual em processo separado retorna somente metadados do primeiro nível", (t) => {
  const a = amostras(t);
  a.pasta(f06); a.pasta(nexus);
  const controle = join(nexus, "roteiro.md");
  a.arquivo(controle);
  a.pasta(join(nexus, "sub")); a.arquivo(join(nexus, "sub", "interno.txt"));
  a.pasta(join(f06, "jarvis")); a.arquivo(join(f06, "jarvis", "outro.txt"));
  a.arquivo(join(nexus, "atalho.LNK"));
  a.vinculo(join(nexus, "fisico.txt"), join(f06, "jarvis", "outro.txt"), false);
  const antes = fs.lstatSync(controle, { bigint: true });
  const nomes = fs.readdirSync(nexus);
  const p = spawnSync(process.execPath, [join(modulo, "consulta-projeto.mts"), pedido], {
    cwd: raiz, encoding: "utf8", windowsHide: true, timeout: 10000,
  });
  assert.ifError(p.error);
  assert.equal(p.status, 0, p.stderr);
  assert.equal(p.stderr, "");
  assert.deepEqual(JSON.parse(p.stdout), { estado: "sucesso", projeto: "Nexus",
    arquivos: [{ nome: "roteiro.md", extensao: ".md" }] });
  t.diagnostic(p.stdout.trim());
  assert.equal(fs.lstatSync(controle, { bigint: true }).mtimeNs, antes.mtimeNs);
  assert.equal(fs.readFileSync(controle, "utf8"), "dados fictícios");
  assert.deepEqual(fs.readdirSync(nexus), nomes);
  assert.deepEqual(fs.readdirSync(raiz), ["f06"]);
});

test("pasta ausente não usa outra raiz e pasta vazia retorna sucesso", (t) => {
  const a = amostras(t);
  a.pasta(f06); a.pasta(join(f06, "jarvis")); a.arquivo(join(f06, "jarvis", "fora.txt"));
  assert.deepEqual(consultarProjeto(pedido), { estado: "indisponivel" });
  a.pasta(nexus);
  assert.deepEqual(consultarProjeto(pedido), { estado: "sucesso", projeto: "Nexus", arquivos: [] });
});

for (const ancestral of [false, true]) {
  test("recusa junção no " + (ancestral ? "ancestral" : "destino"), (t) => {
    const a = amostras(t);
    const alvo = join(raiz, "alvo");
    a.pasta(alvo);
    if (ancestral) {
      a.pasta(join(alvo, "nexus")); a.arquivo(join(alvo, "nexus", "privado.txt"));
      a.juncao(f06, alvo);
    } else {
      a.pasta(f06); a.arquivo(join(alvo, "privado.txt")); a.juncao(nexus, alvo);
    }
    assert.deepEqual(consultarProjeto(pedido), { estado: "indisponivel" });
  });
}

test("link simbólico real omitido, controle listado e alvo intacto", (t) => {
  const a = amostras(t);
  a.pasta(f06); a.pasta(nexus);
  const alvo = join(f06, "alvo.txt"), link = join(nexus, "link.txt");
  a.arquivo(alvo); a.arquivo(join(nexus, "controle.txt"));
  const antes = fs.lstatSync(alvo, { bigint: true });
  try { a.vinculo(link, alvo, true); }
  catch (erro) {
    if (process.platform === "win32" && (erro as NodeJS.ErrnoException).code === "EPERM") {
      t.skip((erro as Error).message); return;
    }
    throw erro;
  }
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.deepEqual(consultarProjeto(pedido), { estado: "sucesso", projeto: "Nexus",
    arquivos: [{ nome: "controle.txt", extensao: ".txt" }] });
  assert.equal(fs.lstatSync(alvo, { bigint: true }).ino, antes.ino);
  assert.equal(fs.readFileSync(alvo, "utf8"), "dados fictícios");
});
