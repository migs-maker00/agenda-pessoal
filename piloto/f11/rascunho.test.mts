import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const repo = resolve(aqui, "../..");
const cli = "piloto/f07/consulta-nexus.mts";
const notas = ["Concluímos a amostra azul.", "Decidimos manter a cor.", "Vamos revisar o contraste."];
const esperado = {ultimoAvanco:notas[0], decisao:notas[1], proximoPasso:notas[2]};

function ambiente(t: TestContext) {
  assert.equal(fs.realpathSync.native(aqui), aqui);
  const raiz = fs.mkdtempSync(join(aqui,".ensaio-"));
  const pasta = join(raiz,".memoria-f10");
  const diretorios = ["piloto","piloto/f07","piloto/f10","piloto/f11","simulacao","simulacao/jarvis-f01"];
  const arquivos = [cli,"piloto/f07/diagnostico.mts","piloto/f10/memoria.mts","piloto/f11/rascunho.mts",
    ...["consulta-projeto","listar-arquivos","projetos-autorizados"].map(n=>"simulacao/jarvis-f01/"+n+".mts")];
  for (const dir of diretorios) fs.mkdirSync(join(raiz,dir));
  for (const f of arquivos) fs.copyFileSync(join(repo,f),join(raiz,f),fs.constants.COPYFILE_EXCL);
  t.after(()=>{
    if (fs.existsSync(pasta)) {
      for (const nome of ["Jarvis.json","Nexus.json"]) {
        const f = join(pasta,nome);
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
      fs.rmdirSync(pasta);
    }
    for (const f of arquivos) fs.unlinkSync(join(raiz,f));
    for (const dir of [...diretorios].reverse()) fs.rmdirSync(join(raiz,dir));
    fs.rmdirSync(raiz);
  });
  function consultar(projeto: string) {
    const p = spawnSync(process.execPath,[join(raiz,cli),"Jarvis, onde paramos no "+projeto+"?"],{
      cwd:raiz,encoding:"utf8",timeout:10000,windowsHide:true,
    });
    assert.ifError(p.error);
    assert.equal(p.stderr,"");
    const r = JSON.parse(p.stdout);
    assert.equal(p.status,r.estado==="sucesso"?0:1);
    return r;
  }
  async function sessao(projeto: string) {
    const p = spawn(process.execPath,[join(raiz,cli),"Jarvis, prepara o resumo do "+projeto],{
      cwd:raiz,timeout:15000,windowsHide:true,
    });
    const fim = once(p,"close");
    let stderr = "";
    p.stderr.setEncoding("utf8").on("data",parte=>{stderr+=parte;});
    const saida = createInterface({input:p.stdout})[Symbol.asyncIterator]();
    async function receber(estado: string) {
      const linha = await saida.next();
      assert.equal(linha.done,false,stderr);
      const evento = JSON.parse(linha.value);
      assert.equal(evento.estado,estado);
      return evento;
    }
    function enviar(...linhas: string[]) { p.stdin.write(linhas.join("\n")+"\n"); }
    async function terminar(estado: string,codigo: number) {
      const resultado = await receber(estado);
      assert.deepEqual(await fim,[codigo,null]);
      assert.equal(stderr,"");
      return resultado;
    }
    await receber("aguardando_notas");
    return {receber,enviar,terminar,fecharEntrada:()=>p.stdin.end()};
  }
  return {pasta, consultar, sessao};
}

test("dois projetos, revisão explícita e leitura exata após reiniciar",async t=>{
  const a = ambiente(t);
  const nexus = await a.sessao("Nexus");
  nexus.enviar(...notas,"revisar");
  const r = await nexus.receber("aguardando_confirmacao");
  assert.deepEqual(r.resumo,esperado);
  assert.equal(r.projeto,"Nexus");
  assert.deepEqual(a.consultar("Nexus"),{estado:"sem_registro",projeto:"Nexus"});
  nexus.enviar(r.confirmar);
  assert.deepEqual(await nexus.terminar("sucesso",0),{estado:"sucesso",projeto:"Nexus",gravado:true});

  const jarvis = await a.sessao("North");
  jarvis.enviar("Avanço: Piloto pronto.","Decisão: Manter a CLI.","Próximo passo: Testar a ajuda.","revisar");
  const outro = await jarvis.receber("aguardando_confirmacao");
  assert.equal(outro.projeto,"Jarvis");
  assert.deepEqual(outro.resumo,{ultimoAvanco:"Piloto pronto.",decisao:"Manter a CLI.",proximoPasso:"Testar a ajuda."});
  jarvis.enviar(outro.confirmar);
  await jarvis.terminar("sucesso",0);
  for (const revisado of [r,outro]) {
    const lido = a.consultar(revisado.projeto);
    assert.deepEqual(lido,{estado:"sucesso",projeto:revisado.projeto,resumo:revisado.resumo});
    t.diagnostic(JSON.stringify(lido));
  }
});

test("campo ausente e nota sem classificação exigem esclarecimento",async t=>{
  const a = ambiente(t), s = await a.sessao("Nexus");
  s.enviar(notas[0],"Talvez azul?","revisar");
  await s.receber("nota_nao_incluida");
  const parcial = await s.receber("rascunho_incompleto");
  assert.deepEqual(parcial.resumo,{ultimoAvanco:notas[0]});
  assert.deepEqual(parcial.faltam,["decisao","proximoPasso"]);
  assert.equal(parcial.confirmar,undefined);
  s.enviar("OK",notas[1],notas[2],"revisar");
  await s.receber("confirmacao_invalida");
  assert.deepEqual((await s.receber("aguardando_confirmacao")).resumo,esperado);
  s.fecharEntrada();
  await s.terminar("sem_confirmacao",1);
  assert.equal(fs.existsSync(a.pasta),false);
});

test("cancelar descarta o rascunho e seu OK não vale na próxima sessão",async t=>{
  const a = ambiente(t), s = await a.sessao("Nexus");
  s.enviar(...notas,"revisar");
  const anterior = await s.receber("aguardando_confirmacao");
  s.enviar("cancelar");
  await s.terminar("cancelado",0);
  const nova = await a.sessao("Nexus");
  nova.enviar(...notas,"revisar");
  const atual = await nova.receber("aguardando_confirmacao");
  assert.notEqual(anterior.confirmar,atual.confirmar);
  nova.enviar(anterior.confirmar,"cancelar");
  await nova.receber("confirmacao_invalida");
  await nova.terminar("cancelado",0);
  assert.equal(fs.existsSync(a.pasta),false);
});

test("editar texto invalida o OK anterior e preserva a correção exata",async t=>{
  const a = ambiente(t), s = await a.sessao("Nexus");
  s.enviar(...notas,"revisar");
  const anterior = await s.receber("aguardando_confirmacao");
  s.enviar("Decisão: Usar verde.",anterior.confirmar,"revisar");
  await s.receber("confirmacao_invalida");
  const atual = await s.receber("aguardando_confirmacao");
  assert.deepEqual(atual.resumo,{...esperado,decisao:"Usar verde."});
  s.enviar(anterior.confirmar);
  await s.receber("confirmacao_invalida");
  assert.equal(fs.existsSync(a.pasta),false);
  s.enviar(atual.confirmar);
  await s.terminar("sucesso",0);
  assert.deepEqual(a.consultar("Nexus").resumo,atual.resumo);
});

test("trocar de projeto limpa os campos e invalida o OK mesmo com texto idêntico",async t=>{
  const a = ambiente(t), s = await a.sessao("Nexus");
  s.enviar(...notas,"revisar");
  const anterior = await s.receber("aguardando_confirmacao");
  s.enviar("Jarvis, prepara o resumo do Jarvis","revisar");
  assert.equal((await s.receber("aguardando_notas")).projeto,"Jarvis");
  assert.deepEqual((await s.receber("rascunho_incompleto")).resumo,{});
  s.enviar(...notas,"revisar");
  const atual = await s.receber("aguardando_confirmacao");
  s.enviar(anterior.confirmar);
  await s.receber("confirmacao_invalida");
  assert.equal(fs.existsSync(a.pasta),false);
  s.enviar(atual.confirmar);
  await s.terminar("sucesso",0);
  assert.equal(a.consultar("Nexus").estado,"sem_registro");
  assert.deepEqual(a.consultar("Jarvis").resumo,esperado);
});
