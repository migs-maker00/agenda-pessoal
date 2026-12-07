import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { consultarFicticio } from "./consulta-nexus.mts";

const raiz = fileURLToPath(new URL("../../simulacao/jarvis-f01/.dados-teste-f03", import.meta.url));
const base = join(raiz, "f07"), nexus = join(base, "nexus"), cfg = join(base, "nexus.json");
const frase = "Jarvis, lista os arquivos do Nexus";
let reservada = false;
before(() => {
  assert.equal(fs.realpathSync(dirname(raiz)), dirname(raiz));
  fs.mkdirSync(raiz); reservada = true;
});
after(() => { if (reservada) fs.rmdirSync(raiz); });

function preparar(t: TestContext) {
  const limpar: (() => void)[] = [];
  t.after(() => { for (const remover of limpar.reverse()) remover(); });
  function pasta(p: string) { fs.mkdirSync(p); limpar.push(() => fs.rmdirSync(p)); }
  function arquivo(p: string) {
    fs.writeFileSync(p, "amostra", { flag: "wx" });
    limpar.push(() => fs.unlinkSync(p));
  }
  pasta(base);
  function cadastrar(nomes: string[], ativo = true, id?: string) {
    const s = fs.statSync(nexus, { bigint: true });
    const texto = JSON.stringify({ versao: 1, ativo, projeto: "Nexus", operacao: "listar-primeiro-nivel",
      raiz: nexus, identidade: id ?? `${s.dev}:${s.ino}`, nomes });
    fs.writeFileSync(cfg, texto, { flag: "wx" }); limpar.push(() => fs.unlinkSync(cfg));
    return createHash("sha256").update(texto).digest("hex");
  }
  return { pasta, arquivo, cadastrar, limpar };
}

test("a frase literal funciona duas vezes com cadastro único e filtros de metadados", t => {
  const a = preparar(t); a.pasta(nexus);
  const nomes = ["roteiro.md", "oculto.txt", "sistema.txt", ".env", "token.txt", "atalho.lnk", "vinculo.txt"];
  for (const n of [...nomes.slice(0,-1), "sem-permissao.txt"]) a.arquivo(join(nexus,n));
  a.arquivo(join(base,"alvo.txt"));
  fs.linkSync(join(base,"alvo.txt"), join(nexus,"vinculo.txt")); a.limpar.push(() => fs.unlinkSync(join(nexus,"vinculo.txt")));
  a.pasta(join(nexus,"sub")); a.arquivo(join(nexus,"sub","interno.txt"));
  const attrib = join(process.env.SystemRoot!, "System32", "attrib.exe");
  for (const [n, flag] of [["oculto.txt","H"],["sistema.txt","S"]]) {
    const p = join(nexus,n);
    assert.equal(spawnSync(attrib, ["+" + flag,p]).status, 0);
    a.limpar.push(() => { assert.equal(spawnSync(attrib, ["-" + flag,p]).status,0); });
  }
  const digest = a.cadastrar([...nomes,"sub"]);
  const antes = fs.readFileSync(cfg);
  const controles = fs.readdirSync(nexus);
  const arquivoControle = join(nexus,"roteiro.md");
  const mtime = fs.statSync(arquivoControle,{bigint:true}).mtimeNs;
  for (let i=0;i<2;i++) {
    const contagens: number[] = [];
    assert.deepEqual(consultarFicticio(frase,digest,n=>contagens.push(n)), {
      estado:"sucesso", arquivos:[{nome:"roteiro.md",extensao:".md"}],
    });
    assert.deepEqual(contagens,[1]);
  }
  assert.deepEqual(fs.readFileSync(cfg),antes);
  assert.equal(fs.statSync(arquivoControle,{bigint:true}).mtimeNs,mtime);
  assert.equal(fs.readFileSync(arquivoControle,"utf8"),"amostra");
  assert.deepEqual(fs.readdirSync(nexus),controles);
  assert.deepEqual(fs.readdirSync(base).sort(),["alvo.txt","nexus","nexus.json"]);
});

test("argumentos fora da gramática e outros projetos não iniciam o leitor", () => {
  for (const pedido of ["liste arquivos do North","liste arquivos do CriptoLab","liste arquivos de Outro",
    "liste arquivos do Nexus ou Jarvis","não liste arquivos do Nexus","liste arquivos de D:\\Nexus","liste arquivos do Nexus e mova tudo"]) {
    assert.equal(consultarFicticio(pedido,"0".repeat(64),()=>assert.fail()).estado,"fora_do_escopo");
  }
});

test("cadastro ausente, revogado ou adulterado causa zero enumerações", t => {
  const a=preparar(t); a.pasta(nexus);
  const contagens: number[] = [];
  const consultar=(digest:string)=>consultarFicticio(frase,digest,n=>contagens.push(n)).estado;
  assert.equal(consultar("0".repeat(64)),"nao_autorizado");
  const digest=a.cadastrar([],false);
  assert.equal(consultar(digest),"revogado");
  fs.writeFileSync(cfg,"{}");
  assert.equal(consultar(digest),"nao_autorizado");
  assert.equal(consultar(createHash("sha256").update("{}").digest("hex")),"nao_autorizado");
  assert.deepEqual(contagens,[0,0,0,0]);
});

test("trocar a pasta ancestral por uma junção impede a leitura do cadastro", t => {
  const a=preparar(t); a.pasta(nexus);
  const digest=a.cadastrar([]);
  const movida=join(raiz,"f07-movida");
  fs.renameSync(base,movida);
  try {
    fs.symlinkSync(movida,base,"junction");
    try {
      const contagens:number[]=[];
      assert.equal(consultarFicticio(frase,digest,n=>contagens.push(n)).estado,"nao_autorizado");
      assert.deepEqual(contagens,[0]);
    } finally { fs.rmdirSync(base); }
  } finally { fs.renameSync(movida,base); }
});

test("pasta ausente não inicia enumeração nem busca alternativa", t => {
  const a=preparar(t); a.pasta(nexus);
  const digest=a.cadastrar([]);
  const movida=join(base,"outra"); fs.renameSync(nexus,movida);
  try {
    const contagens:number[]=[];
    assert.equal(consultarFicticio(frase,digest,n=>contagens.push(n)).estado,"indisponivel");
    assert.deepEqual(contagens,[0]);
  } finally { fs.renameSync(movida,nexus); }
});

test("identidade divergente recusa antes de enumerar", t => {
  const a=preparar(t); a.pasta(nexus);
  const contagens:number[]=[];
  assert.equal(consultarFicticio(frase,a.cadastrar([],true,"0:0"),n=>contagens.push(n)).estado,"indisponivel");
  assert.deepEqual(contagens,[0]);
});

test("junção real no destino é recusada", t => {
  const a=preparar(t); const alvo=join(base,"alvo"); a.pasta(alvo);
  fs.symlinkSync(alvo,nexus,"junction"); a.limpar.push(()=>fs.rmdirSync(nexus));
  const contagens:number[]=[];
  assert.equal(consultarFicticio(frase,a.cadastrar([]),n=>contagens.push(n)).estado,"indisponivel");
  assert.deepEqual(contagens,[0]);
});

test("link simbólico real omitido com controle listado e alvo intacto", t => {
  const a=preparar(t); a.pasta(nexus);
  const alvo=join(base,"alvo.txt"), link=join(nexus,"link.txt");
  a.arquivo(alvo); a.arquivo(join(nexus,"controle.txt"));
  const antes=fs.readFileSync(alvo);
  try { fs.symlinkSync(alvo,link,"file"); }
  catch(e) {
    if ((e as NodeJS.ErrnoException).code === "EPERM") { t.skip((e as Error).message); return; }
    throw e;
  }
  a.limpar.push(()=>fs.unlinkSync(link));
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.deepEqual(consultarFicticio(frase,a.cadastrar(["controle.txt","link.txt"])), {
    estado:"sucesso", arquivos:[{nome:"controle.txt",extensao:".txt"}],
  });
  assert.deepEqual(fs.readFileSync(alvo),antes);
});
