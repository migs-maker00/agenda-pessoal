import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const url = new URL("./demo-inventario.mts", import.meta.url);
const demo = fileURLToPath(url);
const raiz = join(dirname(demo), ".dados-teste-f03");
const entrada = join(raiz, "entrada");
const historico = join(raiz, "historico-f04");
const json = join(historico, "historico.json");

function rodar(corpo?: string) {
  assert.equal(fs.realpathSync(dirname(raiz)), dirname(raiz));
  const args = corpo === undefined ? [demo] : ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import fs from "node:fs";
    import { spawnSync } from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    import { join } from "node:path";
    import { demonstrar } from ${JSON.stringify(url.href)};
    const raiz = ${JSON.stringify(raiz)}, entrada = join(raiz, "entrada");
    const json = join(raiz, "historico-f04", "historico.json");
    ${corpo}
  `];
  const p = spawnSync(process.execPath, args, { encoding: "utf8", windowsHide: true, timeout: 15000 });
  assert.ifError(p.error);
  assert.equal(p.signal, null);
  return p;
}

function exigirRaizLivre() {
  assert.equal(fs.lstatSync(raiz, { throwIfNoEntry: false }), undefined);
}

test("duas demonstrações consecutivas publicam as sugestões e liberam a reserva", (t) => {
  for (let i = 0; i < 2; i++) {
    exigirRaizLivre();
    const p = rodar();
    assert.equal(p.status, 0, p.stderr);
    assert.match(p.stdout, /North - roteiro.txt → Jarvis/);
    assert.match(p.stdout, /Jarvis e Nexus.txt → Revisar/);
    assert.equal(p.stderr, "");
    exigirRaizLivre();
    t.diagnostic(`Execução ${i + 1}: raiz removida; ${p.stdout.trim()}`);
  }
});

test("a reserva ocupada preserva a sentinela", () => {
  exigirRaizLivre();
  fs.mkdirSync(raiz);
  const sentinela = join(raiz, "sentinela.txt");
  fs.writeFileSync(sentinela, "preexistente", { flag: "wx" });
  try {
    const p = rodar();
    assert.equal(p.status, 1);
    assert.match(p.stderr, /EEXIST/);
    assert.equal(p.stdout, "");
    assert.deepEqual(fs.readdirSync(raiz), ["sentinela.txt"]);
    assert.equal(fs.readFileSync(sentinela, "utf8"), "preexistente");
  } finally {
    fs.unlinkSync(sentinela);
    fs.rmdirSync(raiz);
  }
});

test("o segundo processo perde a reserva enquanto o primeiro está ativo", () => {
  exigirRaizLivre();
  const p = rodar(`process.exitCode = demonstrar({ aposPreparar() {
    const outro = spawnSync(process.execPath, [${JSON.stringify(demo)}], {encoding:"utf8", timeout:5000});
    assert.equal(outro.status, 1);
    assert.match(outro.stderr, /EEXIST/);
    assert.equal(outro.stdout, "");
    assert.equal(fs.readdirSync(entrada).length, 2);
  } });`);
  assert.equal(p.status, 0, p.stderr);
  exigirRaizLivre();
});

test("um JSON válido publicado por outro processo vence o conflito sem sobrescrita", () => {
  exigirRaizLivre();
  const bytes = '{"versao":1,"registros":[]}\r\n';
  const escritor = `const fs=require("node:fs"); const fd=fs.openSync(process.argv[1],"wx");
    fs.writeFileSync(fd,process.argv[2]); fs.fsyncSync(fd);
    const {dev,ino,birthtimeNs}=fs.fstatSync(fd,{bigint:true}); fs.closeSync(fd);
    console.log([dev,ino,birthtimeNs].join("/"));`;
  const p = rodar(`process.exitCode = demonstrar({ antesDePublicar() {
    const temporarios = fs.readdirSync(join(raiz, "historico-f04"));
    assert.equal(temporarios.length, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(join(raiz, "historico-f04", temporarios[0]), "utf8")),
      {versao:2, registros:[], inventarios:[{acao:"inventariar",resultado:"sucesso"}]});
    const outro = spawnSync(process.execPath, ["-e", ${JSON.stringify(escritor)}, json, ${JSON.stringify(bytes)}],
      {encoding:"utf8", timeout:5000});
    assert.equal(outro.status, 0, outro.stderr);
    console.error("identidade=" + outro.stdout.trim());
  } });`);
  assert.equal(p.status, 1);
  assert.equal(p.stdout, "");
  assert.match(p.stderr, /EEXIST/);
  const { dev, ino, birthtimeNs } = fs.lstatSync(json, { bigint: true });
  assert.equal(p.stderr.match(/identidade=(\d+\/\d+\/\d+)/)?.[1], [dev, ino, birthtimeNs].join("/"));
  assert.deepEqual(fs.readFileSync(json), Buffer.from(bytes));
  assert.deepEqual(fs.readdirSync(historico), ["historico.json"]);
  assert.deepEqual(fs.readdirSync(raiz), ["historico-f04"]);
  fs.unlinkSync(json);
  fs.rmdirSync(historico);
  fs.rmdirSync(raiz);
});

test("falha de leitura do inventário não imprime sugestões nem deixa artefatos", () => {
  exigirRaizLivre();
  const p = rodar(`const ler = fs.readdirSync;
    fs.readdirSync = function(p,...args) {
      if(p === entrada) throw new Error("falha de leitura injetada");
      return ler.call(this,p,...args);
    };
    syncBuiltinESMExports();
    process.exitCode = demonstrar();`);
  assert.equal(p.status, 1);
  assert.equal(p.stdout, "");
  assert.match(p.stderr, /metadados/);
  exigirRaizLivre();
});

test("preserva amostra substituída e item inesperado", () => {
  exigirRaizLivre();
  const p = rodar(`process.exitCode = demonstrar({ antesDePublicar() {
    const amostra = join(entrada, "North - roteiro.txt");
    fs.renameSync(amostra, join(entrada, "original-movido.txt"));
    fs.writeFileSync(amostra, "arquivo de terceiro", {flag:"wx"});
  } });`);
  assert.equal(p.status, 1);
  assert.equal(p.stdout, "");
  assert.match(p.stderr, /Identidade alterada/);
  assert.deepEqual(fs.readdirSync(entrada).sort(), ["North - roteiro.txt", "original-movido.txt"]);
  assert.equal(fs.readFileSync(join(entrada, "North - roteiro.txt"), "utf8"), "arquivo de terceiro");
  for (const nome of ["North - roteiro.txt", "original-movido.txt"]) fs.unlinkSync(join(entrada, nome));
  fs.rmdirSync(entrada);
  fs.rmdirSync(raiz);
});

test("edição no próprio arquivo é preservada mesmo mantendo sua identidade", () => {
  exigirRaizLivre();
  const p = rodar(`process.exitCode = demonstrar({antesDePublicar() {
    fs.writeFileSync(join(entrada,"North - roteiro.txt"),"edição externa",{flag:"r+"});
  }});`);
  assert.equal(p.status, 1);
  assert.equal(p.stdout, "");
  assert.match(p.stderr, /Conteúdo alterado/);
  const editado = join(entrada, "North - roteiro.txt");
  assert.match(fs.readFileSync(editado, "utf8"), /^edição externa/);
  fs.unlinkSync(editado);
  fs.rmdirSync(entrada);
  fs.rmdirSync(raiz);
});

test("a troca do diretório de entrada preserva as duas subárvores", () => {
  exigirRaizLivre();
  const p = rodar(`process.exitCode = demonstrar({aposPreparar() {
    fs.renameSync(entrada,join(raiz,"entrada-movida"));
    fs.mkdirSync(entrada);
    fs.writeFileSync(join(entrada,"sentinela"),"externo",{flag:"wx"});
  }});`);
  assert.equal(p.status, 1);
  assert.equal(p.stdout, "");
  assert.match(p.stderr, /Identidade alterada/);
  const movida = join(raiz, "entrada-movida");
  assert.deepEqual(fs.readdirSync(movida).sort(), ["Jarvis e Nexus.txt", "North - roteiro.txt"]);
  assert.equal(fs.readFileSync(join(entrada, "sentinela"), "utf8"), "externo");
  for (const nome of ["Jarvis e Nexus.txt", "North - roteiro.txt"]) fs.unlinkSync(join(movida, nome));
  fs.unlinkSync(join(entrada, "sentinela"));
  fs.rmdirSync(entrada);
  fs.rmdirSync(movida);
  fs.rmdirSync(raiz);
});

test("link simbólico real ignorado, controle listado e alvo intacto", (t) => {
  exigirRaizLivre();
  const p = rodar(`let criou=false;
    const alvo=join(raiz,"alvo.txt"), link=join(entrada,"Nexus-link.txt");
    process.exitCode=demonstrar({ aposPreparar() {
      fs.writeFileSync(alvo,"alvo fictício",{flag:"wx"});
      try { fs.symlinkSync(alvo,link,"file"); criou=true; }
      catch(e) { fs.unlinkSync(alvo); throw e; }
      assert.ok(fs.lstatSync(link).isSymbolicLink());
    }, antesDePublicar() {
      assert.ok(criou);
      assert.equal(fs.readFileSync(alvo,"utf8"),"alvo fictício");
      fs.unlinkSync(link); fs.unlinkSync(alvo);
    } });`);
  exigirRaizLivre();
  if (process.platform === "win32" && p.status === 1 && /EPERM:.*symlink/.test(p.stderr)) {
    assert.equal(p.stdout, "");
    t.skip(p.stderr.trim());
    return;
  }
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /North - roteiro.txt → Jarvis/);
  assert.doesNotMatch(p.stdout, /Nexus-link|alvo.txt/);
});
