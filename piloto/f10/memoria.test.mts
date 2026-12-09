import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as esperar } from "node:timers/promises";
import * as fs from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const repo = dirname(dirname(aqui));
const nexus = {ultimoAvanco:"Revisamos a paleta fictícia.", decisao:"Manter azul.", proximoPasso:"Testar contraste."};
const jarvis = {ultimoAvanco:"Validamos o comando fictício.", decisao:"Manter a CLI.", proximoPasso:"Revisar a ajuda."};

function ambiente(t: TestContext) {
  assert.equal(fs.realpathSync.native(aqui), aqui);
  const raiz = fs.mkdtempSync(join(aqui, ".ensaio-"));
  const pastas = ["piloto","piloto/f07","piloto/f10","simulacao","simulacao/jarvis-f01"];
  const arquivos = ["piloto/f07/consulta-nexus.mts","piloto/f07/diagnostico.mts","piloto/f10/memoria.mts",
    ...["consulta-projeto","listar-arquivos","projetos-autorizados"].map(n => "simulacao/jarvis-f01/"+n+".mts")];
  const pasta = join(raiz, ".memoria-f10");
  t.after(() => {
    if (fs.existsSync(pasta)) {
      for (const nome of ["Jarvis.json","Nexus.json","Nexus.json.lock","Nexus.json.tmp"]) {
        const f = join(pasta,nome);
        if (fs.lstatSync(f,{throwIfNoEntry:false})) fs.unlinkSync(f);
      }
      fs.rmdirSync(pasta);
    }
    for (const f of arquivos) fs.unlinkSync(join(raiz,f));
    for (const d of [...pastas].reverse()) fs.rmdirSync(join(raiz,d));
    fs.rmdirSync(raiz);
  });
  for (const d of pastas) fs.mkdirSync(join(raiz,d));
  for (const f of arquivos) fs.copyFileSync(join(repo,f),join(raiz,f),fs.constants.COPYFILE_EXCL);

  function executar(args: string[], entrada = "") {
    const p = spawnSync(process.execPath,[join(raiz,arquivos[0]), ...args],{
      cwd:raiz, input:entrada, encoding:"utf8", windowsHide:true, timeout:10000,
      env:{...process.env,NODE_DISABLE_COMPILE_CACHE:"1"},
    });
    assert.ifError(p.error);
    assert.equal(p.stderr,"");
    const resposta = JSON.parse(p.stdout);
    assert.equal(p.status,resposta.estado === "sucesso" ? 0 : 1);
    return resposta;
  }
  const consultar = (nome: string) => executar(["Jarvis, onde paramos no "+nome+"?"]);
  const gravar = (nome: string, resumo: unknown) =>
    executar(["Jarvis, grave o resumo do "+nome,"--confirmar"],JSON.stringify(resumo));
  return {raiz, cli:join(raiz,arquivos[0]), pasta, executar, consultar, gravar};
}

test("dois projetos persistem em processos novos e North resolve para Jarvis",t=>{
  const a=ambiente(t);
  for (const [nome,resumo] of [["Nexus",nexus],["North",jarvis]] as const)
    assert.deepEqual(a.gravar(nome,resumo),{estado:"sucesso",projeto:nome==="North"?"Jarvis":nome,gravado:true});
  for (const [nome,resumo] of [["Nexus",nexus],["Jarvis",jarvis]] as const) {
    const lido=a.consultar(nome);
    assert.deepEqual(lido,{estado:"sucesso",projeto:nome,resumo});
    t.diagnostic(JSON.stringify(lido));
  }
  const novo={...nexus,proximoPasso:"Conferir cores."};
  assert.equal(a.gravar("Nexus",novo).estado,"sucesso");
  assert.deepEqual(a.consultar("Nexus").resumo,novo);
  assert.deepEqual(a.consultar("North").resumo,jarvis);
});

test("consulta vazia, desconhecido e falta de confirmação não criam armazenamento",t=>{
  const a=ambiente(t);
  assert.deepEqual(a.consultar("Nexus"),{estado:"sem_registro",projeto:"Nexus"});
  assert.deepEqual(a.consultar("Outro"),{estado:"projeto_desconhecido"});
  assert.deepEqual(a.executar(["Jarvis, grave o resumo do Nexus"],JSON.stringify(nexus)),{estado:"confirmacao_necessaria",projeto:"Nexus"});
  assert.equal(a.executar(["Jarvis, grave o resumo do Nexus","--sim"],JSON.stringify(nexus)).estado,"fora_do_escopo");
  assert.equal(a.gravar("Nexus",{decisao:"incompleto"}).estado,"resumo_invalido");
  assert.equal(fs.existsSync(a.pasta),false);
});

test("JSON inválido ou pertencente a outro projeto permanece intacto",t=>{
  const a=ambiente(t);
  fs.mkdirSync(a.pasta);
  const caminho=join(a.pasta,"Nexus.json");
  for(const texto of ["{truncado", JSON.stringify({versao:1,projeto:"Jarvis",resumo:jarvis})]){
    fs.writeFileSync(caminho,texto);
    const ino=fs.statSync(caminho,{bigint:true}).ino;
    assert.deepEqual(a.consultar("Nexus"),{estado:"armazenamento_indisponivel",projeto:"Nexus"});
    assert.deepEqual(a.gravar("Nexus",nexus),{estado:"armazenamento_indisponivel",projeto:"Nexus"});
    assert.equal(fs.readFileSync(caminho,"utf8"),texto);
    assert.equal(fs.statSync(caminho,{bigint:true}).ino,ino);
  }
  assert.deepEqual(fs.readdirSync(a.pasta),["Nexus.json"]);
});

test("trava legada aberta é respeitada e a abandonada é recuperada",t=>{
  const a=ambiente(t);
  assert.equal(a.gravar("Nexus",nexus).estado,"sucesso");
  const aberto = fs.openSync(join(a.pasta,"Nexus.json.lock"),"wx");
  try {
    assert.equal(a.gravar("Nexus",jarvis).estado,"memoria_ocupada");
    assert.equal(a.executar(["Jarvis, grave o resumo do Nexus"],JSON.stringify(jarvis)).estado,"confirmacao_necessaria");
    assert.deepEqual(a.consultar("Nexus").resumo,nexus);
  } finally { fs.closeSync(aberto); }
  assert.equal(a.gravar("Nexus",jarvis).estado,"sucesso");
  assert.deepEqual(a.consultar("Nexus").resumo,jarvis);
});

for (const interromper of [true,false]) {
  test(interromper ? "CLI recupera após morte antes da publicação" : "CLI concorrente preserva o gravador ativo",async t=>{
    const a=ambiente(t);
    assert.equal(a.gravar("Nexus",nexus).estado,"sucesso");
    const registro=join(a.pasta,"Nexus.json"), temporario=registro+".tmp";
    const original=fs.readFileSync(registro);
    const pronto=join(a.raiz,"pronto"), liberar=join(a.raiz,"liberar");
    // Barreira só no processo filho deste teste, após fsync e antes do rename real.
    const barreira = `
      import fs from "node:fs";
      import {syncBuiltinESMExports} from "node:module";
      const publicar=fs.renameSync;
      fs.renameSync=(origem,destino)=>{
        if(destino===${JSON.stringify(registro)}) {
          fs.writeFileSync(${JSON.stringify(pronto)},"",{flag:"wx"});
          const prazo=Date.now()+20000;
          while(!fs.existsSync(${JSON.stringify(liberar)})){
            if(Date.now()>prazo)throw Error("Barreira expirou");
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);
          }
        }
        return publicar(origem,destino);
      };
      syncBuiltinESMExports();`;
    const emAndamento={...nexus,proximoPasso:"Publicação do primeiro gravador."};
    const filho=spawn(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(barreira),
      a.cli,"Jarvis, grave o resumo do Nexus","--confirmar"],{cwd:a.raiz,windowsHide:true});
    const fim=new Promise<{codigo:number|null;sinal:NodeJS.Signals|null}>((resolver,rejeitar)=>{
      filho.once("error",rejeitar);
      filho.once("close",(codigo,sinal)=>resolver({codigo,sinal}));
    });
    let stdout="";
    filho.stdout.setEncoding("utf8").on("data",texto=>{stdout+=texto;});
    filho.stdin.end(JSON.stringify(emAndamento));
    try {
      const prazo=Date.now()+10000;
      while(!fs.existsSync(pronto)) {
        assert.ok(filho.exitCode===null && Date.now()<prazo,"O gravador não chegou à barreira");
        await esperar(20);
      }
      assert.deepEqual(JSON.parse(fs.readFileSync(temporario,"utf8")).resumo,emAndamento);
      assert.equal(a.gravar("Nexus",jarvis).estado,"memoria_ocupada");
      assert.deepEqual(fs.readFileSync(registro),original);
      if (interromper) {
        assert.equal(filho.kill("SIGKILL"),true);
        assert.equal((await fim).sinal,"SIGKILL");
        assert.equal(stdout,"");
        assert.equal(fs.existsSync(registro+".lock"),false);
        assert.equal(fs.existsSync(temporario),true);
        assert.deepEqual(a.consultar("Nexus"),{estado:"sucesso",projeto:"Nexus",resumo:nexus});
        assert.deepEqual(fs.readFileSync(registro),original);
        assert.equal(a.gravar("Nexus",jarvis).estado,"sucesso");
        assert.deepEqual(a.consultar("Nexus").resumo,jarvis);
      } else {
        fs.writeFileSync(liberar,"",{flag:"wx"});
        assert.equal((await fim).codigo,0);
        assert.equal(JSON.parse(stdout).gravado,true);
        assert.deepEqual(a.consultar("Nexus").resumo,emAndamento);
      }
      assert.deepEqual(fs.readdirSync(a.pasta),["Nexus.json"]);
    } finally {
      if(filho.exitCode===null && filho.signalCode===null) filho.kill("SIGKILL");
      await fim;
      for(const f of [pronto,liberar]) if(fs.existsSync(f)) fs.unlinkSync(f);
    }
  });
}

test("destino de armazenamento inválido é preservado",t=>{
  const a=ambiente(t);
  fs.writeFileSync(a.pasta,"sentinela",{flag:"wx"});
  try {
    assert.equal(a.consultar("Nexus").estado,"armazenamento_indisponivel");
    assert.equal(a.gravar("Nexus",nexus).estado,"armazenamento_indisponivel");
    assert.equal(fs.readFileSync(a.pasta,"utf8"),"sentinela");
  } finally { fs.unlinkSync(a.pasta); }
});

test("CLI preserva a recusa da listagem e do PDF sem autorização",()=>{
  const env={...process.env};
  delete env.JARVIS_F09_AUTORIZACAO;
  for(const [frase,estado] of [["Jarvis, lista os arquivos de Outro","fora_do_escopo"],
      ["Jarvis, reconheça o PDF amostra.pdf do Nexus","nao_autorizado"]]){
    const p=spawnSync(process.execPath,[join(repo,"piloto/f07/consulta-nexus.mts"),frase],{
      env, encoding:"utf8",timeout:10000,windowsHide:true,
    });
    assert.ifError(p.error);
    assert.equal(p.status,1);
    assert.deepEqual(JSON.parse(p.stdout),{estado});
  }
});
