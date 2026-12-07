import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { consultarFicticio, selecionarPowerShell } from "./consulta-nexus.mts";

const raiz = fileURLToPath(new URL("../../simulacao/jarvis-f01/.dados-teste-f03", import.meta.url));
const base = join(raiz, "f07"), nexus = join(base, "nexus"), ancora = join(base,"Ancora");
const dedicada=join(ancora,"F07"), cfg=join(dedicada,"nexus.json"), runtime=join(raiz,"runtime-f07");
const frase = "Jarvis, lista os arquivos do Nexus";
let reservada = false;
before(() => {
  assert.equal(fs.realpathSync(dirname(raiz)), dirname(raiz));
  fs.mkdirSync(raiz); reservada = true;
  fs.mkdirSync(runtime);
});
after(() => { if (reservada) { fs.rmdirSync(runtime); fs.rmdirSync(raiz); } });

// Somente a reserva desta suíte e os objetos que ela criou dentro da reserva.
function aclFixture(modo: "proteger" | "UsersWrite" | "DeleteChild") {
  for (const p of [raiz,base,ancora,dedicada,cfg]) {
    assert.equal(fs.realpathSync(p),p);
    assert.ok(!fs.lstatSync(p).isSymbolicLink());
  }
  assert.equal(fs.statSync(cfg).nlink,1);
  const script = `
    $ErrorActionPreference='Stop'
    $usuario=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $usuarios=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')
    foreach ($p in @('f07/Ancora','f07/Ancora/F07','f07/Ancora/F07/nexus.json')) {
      $item=Get-Item -LiteralPath $p
      $acl=[IO.FileSystemAclExtensions]::GetAccessControl($item,[Security.AccessControl.AccessControlSections]::Access)
      $acl.SetAccessRuleProtection($true,$false)
      foreach ($r in $acl.GetAccessRules($true,$false,[Security.Principal.SecurityIdentifier])) { $acl.RemoveAccessRuleSpecific($r) }
      foreach ($sid in @($usuario,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))) {
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','Allow'))
      }
      $rights = if ($p -eq 'f07/Ancora') { 'ReadAndExecute,CreateDirectories' } else { 'ReadAndExecute' }
      if ($env:F07_ESTADO -eq 'DeleteChild' -and $p -eq 'f07/Ancora') { $rights += ',DeleteSubdirectoriesAndFiles' }
      if ($env:F07_ESTADO -eq 'UsersWrite' -and $p -eq 'f07/Ancora/F07/nexus.json') { $rights += ',WriteData' }
      $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($usuarios,$rights,'Allow'))
      [IO.FileSystemAclExtensions]::SetAccessControl($item,$acl)
    }`;
  const p=spawnSync(process.env.F07_PWSH_TESTE!,["-NoProfile","-NonInteractive","-Command",script],{
    cwd:raiz,encoding:"utf8",windowsHide:true,env:{...process.env,F07_ESTADO:modo,TEMP:runtime,TMP:runtime,
      POWERSHELL_TELEMETRY_OPTOUT:"1",PSModuleAnalysisCachePath:"NUL",DOTNET_EnableDiagnostics:"0"},
  });
  assert.equal(p.status,0,p.stderr);
}

function preparar(t: TestContext) {
  const limpar: (() => void)[] = [];
  t.after(() => { for (const remover of limpar.reverse()) remover(); });
  function pasta(p: string) { fs.mkdirSync(p); limpar.push(() => fs.rmdirSync(p)); }
  function arquivo(p: string) {
    fs.writeFileSync(p, "amostra", { flag: "wx" });
    limpar.push(() => fs.unlinkSync(p));
  }
  pasta(base);
  pasta(ancora); pasta(dedicada);
  function cadastrar(nomes: string[], ativo = true, id?: string) {
    const s = fs.statSync(nexus, { bigint: true });
    const texto = JSON.stringify({ versao: 1, ativo, projeto: "Nexus", operacao: "listar-primeiro-nivel",
      raiz: nexus, identidade: id ?? `${s.dev}:${s.ino}`, nomes });
    fs.writeFileSync(cfg, texto, { flag: "wx" }); limpar.push(() => fs.unlinkSync(cfg));
    aclFixture("proteger");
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
  a.cadastrar([...nomes,"sub"]);
  const antes = fs.readFileSync(cfg);
  const controles = fs.readdirSync(nexus);
  const arquivoControle = join(nexus,"roteiro.md");
  const mtime = fs.statSync(arquivoControle,{bigint:true}).mtimeNs;
  for (let i=0;i<2;i++) {
    const contagens: number[] = [];
    assert.deepEqual(consultarFicticio(frase,(n,e)=>{ contagens.push(n); t.diagnostic(`etapa=${e}, enumerações=${n}`); }), {
      estado:"sucesso", arquivos:[{nome:"roteiro.md",extensao:".md"}],
    });
    assert.deepEqual(contagens,[1]);
  }
  assert.deepEqual(fs.readFileSync(cfg),antes);
  assert.equal(fs.statSync(arquivoControle,{bigint:true}).mtimeNs,mtime);
  assert.equal(fs.readFileSync(arquivoControle,"utf8"),"amostra");
  assert.deepEqual(fs.readdirSync(nexus),controles);
  assert.deepEqual(fs.readdirSync(base).sort(),["Ancora","alvo.txt","nexus"]);
});

for (const [modo, etapa] of [["UsersWrite","acl-arquivo"],["DeleteChild","acl-pai"]] as const) {
  test("recusa ACL específica: "+modo,t=>{
    const a=preparar(t); a.pasta(nexus);
    a.cadastrar(["controle.md"]);
    aclFixture(modo);
    const prova: unknown[]=[];
    assert.equal(consultarFicticio(frase,(n,e)=>prova.push([n,e])).estado,"nao_autorizado");
    assert.deepEqual(prova,[[0,etapa]]);
  });
}

test("argumentos fora da gramática e outros projetos não iniciam o leitor", () => {
  for (const pedido of ["liste arquivos do North","liste arquivos do CriptoLab","liste arquivos de Outro",
    "liste arquivos do Nexus ou Jarvis","não liste arquivos do Nexus","liste arquivos de D:\\Nexus","liste arquivos do Nexus e mova tudo"]) {
    assert.equal(consultarFicticio(pedido,()=>assert.fail()).estado,"fora_do_escopo");
  }
});

test("cadastro ausente causa zero enumerações", t => {
  const a=preparar(t); a.pasta(nexus);
  const contagens: number[] = [];
  assert.equal(consultarFicticio(frase,n=>contagens.push(n)).estado,"nao_autorizado");
  assert.deepEqual(contagens,[0]);
});

test("cadastro protegido e revogado retorna revogado antes do inventário", t => {
  const a=preparar(t); a.pasta(nexus); a.cadastrar([],false);
  const contagens:number[]=[];
  assert.equal(consultarFicticio(frase,n=>contagens.push(n)).estado,"revogado");
  assert.deepEqual(contagens,[0]);
});

test("cadastro inválido é recusado ao validar o conteúdo", t => {
  const a=preparar(t); a.pasta(nexus); a.cadastrar([]);
  fs.writeFileSync(cfg,"{}");
  const prova:unknown[]=[];
  assert.equal(consultarFicticio(frase,(n,e)=>prova.push([n,e])).estado,"nao_autorizado");
  assert.deepEqual(prova,[[0,"conteudo"]]);
});

test("trocar a pasta ancestral por uma junção impede a leitura do cadastro", t => {
  const a=preparar(t); a.pasta(nexus);
  a.cadastrar([]);
  const movida=join(raiz,"f07-movida");
  fs.renameSync(base,movida);
  try {
    fs.symlinkSync(movida,base,"junction");
    try {
      const contagens:number[]=[];
      assert.equal(consultarFicticio(frase,n=>contagens.push(n)).estado,"nao_autorizado");
      assert.deepEqual(contagens,[0]);
    } finally { fs.rmdirSync(base); }
  } finally { fs.renameSync(movida,base); }
});

test("pasta ausente não inicia enumeração nem busca alternativa", t => {
  const a=preparar(t); a.pasta(nexus);
  a.cadastrar([]);
  const movida=join(base,"outra"); fs.renameSync(nexus,movida);
  try {
    const contagens:number[]=[];
    assert.equal(consultarFicticio(frase,n=>contagens.push(n)).estado,"indisponivel");
    assert.deepEqual(contagens,[0]);
  } finally { fs.renameSync(movida,nexus); }
});

test("identidade divergente recusa antes de enumerar", t => {
  const a=preparar(t); a.pasta(nexus);
  const contagens:number[]=[];
  a.cadastrar([],true,"0:0");
  assert.equal(consultarFicticio(frase,n=>contagens.push(n)).estado,"indisponivel");
  assert.deepEqual(contagens,[0]);
});

test("junção real no destino é recusada", t => {
  const a=preparar(t); const alvo=join(base,"alvo"); a.pasta(alvo);
  fs.symlinkSync(alvo,nexus,"junction"); a.limpar.push(()=>fs.rmdirSync(nexus));
  const contagens:number[]=[];
  a.cadastrar([]);
  assert.equal(consultarFicticio(frase,n=>contagens.push(n)).estado,"indisponivel");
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
  a.cadastrar(["controle.txt","link.txt"]);
  assert.deepEqual(consultarFicticio(frase), {
    estado:"sucesso", arquivos:[{nome:"controle.txt",extensao:".txt"}],
  });
  assert.deepEqual(fs.readFileSync(alvo),antes);
});

type Cenario = "sucesso" | "revogado" | "sem_cadastro" | "identidade" | "apos_permissao" |
  "sem_executavel" | "sessao_invalida" | "timeout" | "protocolo" | "stderr" | "versao";

test("seleção local preserva o padrão e recusa caminhos fora do executável aprovado",()=>{
  assert.equal(selecionarPowerShell(undefined),"C:\\Program Files\\PowerShell\\7\\pwsh.exe");
  for (const caminho of ["","pwsh.exe",".\\pwsh.exe","\\\\servidor\\pasta\\pwsh.exe",join(runtime,"pwsh.exe")])
    assert.equal(selecionarPowerShell(caminho),undefined);
});

// A cópia da CLI conserva o processamento de argv, stdout, stderr e código de saída.
// Apenas esta reserva aponta o processo para o cadastro fictício e contém as falhas induzidas.
function rodarCliDeTeste(t: TestContext, cenario: Cenario) {
  const a = preparar(t);
  a.pasta(nexus);
  a.arquivo(join(nexus,"amostra-privada.md"));
  if (cenario !== "sem_cadastro")
    a.cadastrar(["amostra-privada.md"], cenario !== "revogado", cenario === "identidade" ? "0:0" : undefined);

  const piloto = join(runtime,"piloto","f07");
  const simulacao = join(runtime,"simulacao","jarvis-f01");
  for (const dir of [dirname(piloto),piloto,dirname(simulacao),simulacao]) a.pasta(dir);
  const gravar = (caminho: string, texto: string) => {
    fs.writeFileSync(caminho,texto,{flag:"wx"});
    a.limpar.push(() => fs.unlinkSync(caminho));
    return caminho;
  };
  const ler = (nome: string) => fs.readFileSync(new URL(nome,import.meta.url),"utf8");
  function substituir(texto: string, de: string, para: string) {
    assert.equal(texto.split(de).length,2,de);
    return texto.replace(de,()=>para);
  }
  let cli = ler("./consulta-nexus.mts");
  const fixture = "../../simulacao/jarvis-f01/.dados-teste-f03/f07";
  cli = substituir(cli,fixture,new URL(fixture,import.meta.url).href);
  if (cenario !== "sessao_invalida")
    cli = substituir(cli,"false, undefined, emitirDiagnostico","true, undefined, emitirDiagnostico");
  let leitor = substituir(ler("./metadados-windows.ps1"),
    "(Join-Path $PSScriptRoot '../../simulacao/jarvis-f01/.dados-teste-f03/f07')",
    "'"+base.replaceAll("'","''")+"'");
  if (cenario === "apos_permissao")
    leitor = substituir(leitor,"$enumeracoes++","$enumeracoes++\n    throw 'amostra-privada.md SEGREDO-DO-TESTE'");
  if (cenario === "timeout") {
    cli = substituir(cli,"timeout: 20000","timeout: 500");
    leitor = "Start-Sleep -Seconds 5";
  }
  if (cenario === "protocolo")
    leitor = `[Console]::WriteLine('{"estado":"indisponivel","etapa":"inventario","enumeracoes":0,"segredo":"SEGREDO-DO-TESTE"}')`;
  if (cenario === "stderr") leitor = "[Console]::Error.WriteLine('SEGREDO-DO-TESTE')";
  if (cenario === "sessao_invalida") leitor = "throw 'leitor de teste não deveria iniciar'";
  const script = gravar(join(piloto,"metadados-windows.ps1"),leitor);
  const entrada = gravar(join(piloto,"consulta-nexus.mts"),cli);
  const componentes = [entrada, script, gravar(join(piloto,"diagnostico.mts"),ler("./diagnostico.mts"))];
  for (const nome of ["consulta-projeto.mts","listar-arquivos.mts","projetos-autorizados.mts"])
    componentes.push(gravar(join(simulacao,nome),ler("../../simulacao/jarvis-f01/"+nome)));
  function fingerprintEsperado() {
    const digests = componentes.map(f => createHash("sha256").update(fs.readFileSync(f)).digest());
    return "fingerprint-codigo-sha256:"+createHash("sha256").update(Buffer.concat(digests)).digest("hex");
  }
  const versao = fingerprintEsperado();
  const env = {...process.env};
  if (cenario === "sem_executavel") env.F07_PWSH_TESTE = join(runtime,"ausente.exe");
  if (cenario === "sessao_invalida") env.JARVIS_PWSH_SESSAO = join(runtime,"pwsh.exe");
  const executar = (pedido: string) => spawnSync(process.execPath,[entrada,pedido],{
    cwd:runtime, env, encoding:"utf8", timeout:30000, windowsHide:true,
  });
  if (cenario === "versao") {
    function verificar(esperado: string) {
      const p = executar("pedido fora do escopo");
      assert.ifError(p.error);
      assert.equal(p.status,1);
      assert.deepEqual(JSON.parse(p.stdout),{estado:"fora_do_escopo"});
      assert.equal(JSON.parse(p.stderr.trimEnd().split(/\r?\n/)[1]).versao,esperado);
    }
    verificar(versao);
    fs.appendFileSync(script,"\n# amostra de revisão local\n");
    assert.notEqual(fingerprintEsperado(),versao);
    verificar(fingerprintEsperado());
    const reservado = join(piloto,"leitor-reservado.ps1");
    fs.renameSync(script,reservado);
    try { verificar("desconhecida"); } finally { fs.renameSync(reservado,script); }
  }
  const processo = executar(frase);
  assert.ifError(processo.error);
  return { processo, versao };
}

test("F08 CLI identifica os bytes sem Git, distingue edição e tolera componente ausente",t=>{
  assert.equal(rodarCliDeTeste(t,"versao").processo.status,0);
});

test("F08 CLI preserva a lista e mantém stderr vazio no sucesso",t=>{
  const {processo:p}=rodarCliDeTeste(t,"sucesso");
  assert.equal(p.status,0,p.stderr);
  assert.equal(p.stderr,"");
  assert.deepEqual(JSON.parse(p.stdout),{estado:"sucesso",arquivos:[{nome:"amostra-privada.md",extensao:".md"}]});
});

const registros = [
  ["revogado","revogado","revogado","bloqueio","conteudo"],
  ["sem_cadastro","nao_autorizado","nao_autorizado","bloqueio","cadastro"],
  ["identidade","indisponivel","raiz_indisponivel","anterior_a_confirmacao","identidade"],
  ["sem_executavel","indisponivel","leitor_indisponivel","anterior_a_confirmacao","processo"],
  ["sessao_invalida","indisponivel","leitor_indisponivel","anterior_a_confirmacao","processo"],
  ["timeout","indisponivel","tempo_esgotado","sem_confirmacao","processo"],
  ["protocolo","indisponivel","resposta_invalida","sem_confirmacao","processo"],
  ["stderr","indisponivel","processo_interrompido","sem_confirmacao","processo"],
  ["apos_permissao","indisponivel","inventario_interrompido","posterior_a_confirmacao","inventario"],
] as const;
const ids = new Set<string>();
for (const [cenario,estado,codigo,classe,etapa] of registros) {
  test("F08 CLI diagnostica "+cenario,t=>{
    const {processo:p,versao}=rodarCliDeTeste(t,cenario);
    assert.equal(p.status,1,p.stderr);
    assert.deepEqual(JSON.parse(p.stdout),{estado});
    const linhas=p.stderr.trimEnd().split(/\r?\n/);
    assert.equal(linhas.length,2,p.stderr);
    assert.doesNotMatch(p.stderr,/SEGREDO-DO-TESTE|amostra-privada|[A-Za-z]:[\\/]|Error:|\bat /);
    const r=JSON.parse(linhas[1]);
    assert.match(r.id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.ok(!ids.has(r.id)); ids.add(r.id);
    assert.ok(linhas[0].endsWith("["+r.id+"]"));
    const processo=etapa==="processo";
    assert.deepEqual(r,{schema:1,id:r.id,codigo,classe,etapa,componente:"consulta-nexus",
      arquivo:processo?"consulta-nexus.mts":"metadados-windows.ps1",
      funcao:processo?"consultar":"<script>",versao});
    if (cenario==="apos_permissao") t.diagnostic(linhas.join(" "));
  });
}
