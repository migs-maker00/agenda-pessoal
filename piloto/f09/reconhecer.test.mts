import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const aqui=dirname(fileURLToPath(import.meta.url)), repo=resolve(aqui,"../..");
let reserva: string, entrada: string, cli: string, marcador: string;
const remover: (()=>void)[]=[];
const itens: {nome:string; id:string; sha256:string}[]=[];
const hash=(p:string)=>createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const id=(p:string)=>{const s=fs.statSync(p,{bigint:true});return s.dev+":"+s.ino};
function pasta(p:string){fs.mkdirSync(p); remover.push(()=>fs.rmdirSync(p));}
function arquivo(p:string,b:Buffer|string){fs.writeFileSync(p,b,{flag:"wx"});remover.push(()=>fs.unlinkSync(p));}

before(()=>{
  assert.equal(fs.realpathSync.native(aqui),aqui);
  reserva=fs.mkdtempSync(join(aqui,".ensaio-"));remover.push(()=>fs.rmdirSync(reserva));
  // O antivírus local usa esta subpasta de TEMP. Reserve-a para remoção somente se vazia.
  pasta(join(reserva,"_norton_"));
  entrada=join(reserva,"entrada");pasta(entrada);
  marcador=join(reserva,"chamadas");
  arquivo(marcador,"");
  for(const d of ["piloto","piloto/f07","piloto/f09","simulacao","simulacao/jarvis-f01"]) pasta(join(reserva,d));
  for(const f of ["piloto/f07/consulta-nexus.mts","piloto/f07/diagnostico.mts","piloto/f09/reconhecer.mts",
    "simulacao/jarvis-f01/consulta-projeto.mts","simulacao/jarvis-f01/listar-arquivos.mts","simulacao/jarvis-f01/projetos-autorizados.mts"])
    arquivo(join(reserva,f),fs.readFileSync(join(repo,f)));
  cli=join(reserva,"piloto/f07/consulta-nexus.mts");
  let codigo=fs.readFileSync(join(aqui,"reconhecer.py"),"utf8");
  const alvo='RAIZ = Path(r"D:\\Arquivos de Programas\\ChatGPT\\Nexus")';
  assert.equal(codigo.split(alvo).length,2);
  codigo=codigo.replace(alvo,()=> "RAIZ = Path("+JSON.stringify(entrada)+")");
  const leitor="    from pypdf import PdfReader";
  assert.equal(codigo.split(leitor).length,2);
  codigo=codigo.replace(leitor,()=>"    with open("+JSON.stringify(marcador)+", 'ab') as log: log.write(b'1')\n"+leitor);
  // Somente na cópia de teste: conte chamadas de ReadFile e consulte o pico do Job Object.
  const leituras=join(reserva,"leituras"), pico=join(reserva,"pico");
  arquivo(leituras,""); arquivo(pico,"");
  const extracoes=join(reserva,"extracoes");
  arquivo(extracoes,"");
  const extrair='            texto = normalizar(pagina.extract_text() or "")';
  assert.equal(codigo.split(extrair).length,2);
  codigo=codigo.replace(extrair,()=>"            with open("+JSON.stringify(extracoes)+", 'ab') as log: log.write(b'1')\n"+extrair);
  const chamada="        if not ler(h, buf, info.baixo,";
  assert.equal(codigo.split(chamada).length,2);
  codigo=codigo.replace(chamada,()=>"        with open("+JSON.stringify(leituras)+", 'ab') as log: log.write(b'1')\n"+chamada);
  const localJob="    # O kernel mantém o handle";
  assert.equal(codigo.split(localJob).length,2);
  codigo=codigo.replace(localJob,()=>`    import atexit
    @atexit.register
    def medir_pico():
        consultar = api("QueryInformationJobObject", w.BOOL, w.HANDLE, ct.c_int, w.LPVOID, w.DWORD, w.LPVOID)
        info = Limites()
        if consultar(job, 9, ct.byref(info), ct.sizeof(info), None):
            Path(${JSON.stringify(pico)}).write_text(str(info.picos[0]), encoding="ascii")
`+localJob);
  arquivo(join(reserva,"piloto/f09/reconhecer.py"),codigo);
  const python=join(userInfo().homedir,".cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe");
  const gerar=`import io, sys
from reportlab.pdfgen.canvas import Canvas
b = io.BytesIO()
c = Canvas(b)
c.showPage()
for pagina in sys.argv[1].split(chr(12)):
    if pagina: c.drawString(55,650,pagina)
    c.showPage()
for _ in range(int(sys.argv[2])-1): c.showPage()
c.save()
sys.stdout.buffer.write(b.getvalue())`;
  for(const [nome,texto] of [["01.pdf","Identidade visual: paleta cromática"],["Nota fiscal 02.pdf","Identidade visual: paleta cromática"],
      ["Projeto A.pdf",""],["Projeto B.pdf","Nota fiscal: valor total"],["longo.pdf","Identidade visual: paleta cromática"],
      ["04.pdf","Identidade visual\fTipografia\fLogotipos"],
      ["Guia de identidade visual.pdf","Tipografia e logotipo"],
      ["05.pdf","Identidade visual\fTipografia\fTipografias"],
      ["06.pdf","Logotipo"],
      ["07.pdf","Identidade visual\fTipografia e logotipo\fNota fiscal: valor total"],
      ["grande.pdf",null],["invalido.pdf",null]]) {
    const p=join(entrada,nome);
    if(texto===null) arquivo(p,nome==="grande.pdf"?Buffer.alloc(16*1024*1024+1):"amostra inválida");
    else {
      const proc=spawnSync(python,["-I","-B","-c",gerar,texto,nome==="longo.pdf"?"34":"1"],{timeout:10000,env:{SystemRoot:process.env.SystemRoot,TEMP:reserva,TMP:reserva}});
      assert.equal(proc.status,0,proc.stderr?.toString()); arquivo(p,proc.stdout);
    }
    itens.push({nome,id:id(p),sha256:hash(p)});
  }
  // A imagem RGB está na primeira página. A única evidência distintiva está na página 34.
  const gerarIlustrado=`import io, random, sys
from PIL import Image
from reportlab import rl_config
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas
rl_config.useA85 = 0
b = io.BytesIO()
c = Canvas(b, invariant=1)
imagem = Image.frombytes("RGB", (2200,2100), random.Random(9).randbytes(2200*2100*3))
c.drawImage(ImageReader(imagem), 48, 100, width=480, height=458)
for _ in range(33): c.showPage()
c.drawString(55,650,"Identidade visual: paleta cromática")
c.save()
sys.stdout.buffer.write(b.getvalue())`;
  const ilustrado=spawnSync(python,["-I","-B","-c",gerarIlustrado],{
    timeout:20000,maxBuffer:16*1024*1024,env:{SystemRoot:process.env.SystemRoot,TEMP:reserva,TMP:reserva},
  });
  assert.ifError(ilustrado.error);
  assert.equal(ilustrado.status,0,ilustrado.stderr.toString());
  const nome="03.pdf", p=join(entrada,nome);
  arquivo(p,ilustrado.stdout);
  itens.push({nome,id:id(p),sha256:hash(p)});
});

after(()=>{
  try {for(const item of itens){const p=join(entrada,item.nome);assert.equal(id(p),item.id);assert.equal(hash(p),item.sha256);}}
  finally {for(const limpar of remover.reverse()) limpar();}
});

function consulta(nome:string, alteracoes:Record<string,unknown>|null={}, chamadas=0) {
  const antes=fs.statSync(marcador).size;
  const env={...process.env};
  if(alteracoes===null) delete env.JARVIS_F09_AUTORIZACAO;
  else env.JARVIS_F09_AUTORIZACAO=JSON.stringify({ativo:true,operacao:"reconhecer-pdf-nexus",raizId:id(entrada),arquivos:itens,...alteracoes});
  const p=spawnSync(process.execPath,[cli,"Jarvis, reconheça o PDF "+nome+" do Nexus"],{env,encoding:"utf8",windowsHide:true,timeout:12000});
  assert.ifError(p.error);assert.equal(p.stderr,"");
  const r=JSON.parse(p.stdout);assert.equal(p.status,r.estado==="sucesso"?0:1);
  assert.equal(fs.statSync(marcador).size-antes,chamadas,JSON.stringify(r));
  return r;
}

for(const nome of ["01.pdf","Nota fiscal 02.pdf"]){
  test("CLI identifica o conteúdo de "+nome+" na segunda página",t=>{
    const r=consulta(nome,{},1);
    assert.deepEqual(r,{estado:"sucesso",nome,identificacao:"Guia de identidade visual",pagina:2,evidencia:"paleta cromática",divergencia:nome!=="01.pdf"});
    t.diagnostic(JSON.stringify(r));
  });
}
test("ambiguidade e nome ausente não abrem o leitor",()=>{
  assert.deepEqual(consulta("Projeto"),{estado:"esclarecer",candidatos:["Projeto A.pdf","Projeto B.pdf"]});
  assert.deepEqual(consulta("ausente.pdf"),{estado:"nao_encontrado"});
});
test("guia com sinais independentes em páginas distintas",t=>{
  const r=consulta("04.pdf",{},1);
  assert.deepEqual(r,{estado:"sucesso",nome:"04.pdf",identificacao:"Guia de identidade visual",pagina:2,
    evidencia:"identidade visual (p. 2), tipografia (p. 3), logotipo (p. 4)",divergencia:false});
  t.diagnostic(JSON.stringify(r));
});
for (const [nome,motivo] of [["Guia de identidade visual.pdf","nome sugestivo sem expressão no conteúdo"],
    ["05.pdf","mesmo sinal repetido"],["06.pdf","termo isolado"],["07.pdf","conflito com nota fiscal"]]) {
  test("recusa "+motivo,()=>assert.deepEqual(consulta(nome,{},1),{estado:"nao_reconhecivel"}));
}
function medirConsulta(nome:string) {
  const bytes=fs.statSync(join(entrada,nome)).size;
  const pico=join(reserva,"pico");
  const contador=join(reserva,"extracoes");
  const antes=fs.statSync(contador).size;
  fs.truncateSync(pico);
  const inicio=performance.now();
  const resposta=consulta(nome,{},1);
  const ms=Math.round(performance.now()-inicio);
  const picoBytes=Number(fs.readFileSync(pico,"ascii"));
  assert.ok(picoBytes>0 && picoBytes<=256*1024*1024);
  return {bytes,ms,picoBytes,resposta,extracoes:fs.statSync(contador).size-antes};
}
test("CLI identifica a página 34 no PDF ilustrado de 13 a 14 MiB",t=>{
  const medicao=medirConsulta("03.pdf");
  assert.ok(medicao.bytes>=13*1024*1024 && medicao.bytes<=14*1024*1024);
  assert.equal(medicao.extracoes,34);
  assert.deepEqual(medicao.resposta,{estado:"sucesso",nome:"03.pdf",identificacao:"Guia de identidade visual",pagina:34,evidencia:"paleta cromática",divergencia:false});
  t.diagnostic(JSON.stringify(medicao));
});
test("CLI recusa 35 páginas antes da primeira extração",t=>{
  const medicao=medirConsulta("longo.pdf");
  assert.ok(medicao.bytes<16*1024*1024);
  assert.equal(medicao.extracoes,0);
  assert.deepEqual(medicao.resposta,{estado:"limite_paginas_excedido",paginas:35,limite:34});
  t.diagnostic(JSON.stringify(medicao));
});
test("ausência, revogação, operação, identidade e hash incorretos recusam antes do parser",()=>{
  for(const grant of [null,{ativo:false},{operacao:"listar-primeiro-nivel"},{raizId:"0:0"},
    {arquivos:[{...itens[0],id:"0:0"}]},{arquivos:[{...itens[0],sha256:"0".repeat(64)}]}])
    assert.deepEqual(consulta("01.pdf",grant),{estado:"nao_autorizado"});
});
test("PDF inválido e PDF sem texto não recebem identificação",()=>{
  for(const nome of ["invalido.pdf","Projeto A.pdf"]) assert.deepEqual(consulta(nome,{},1),{estado:"nao_reconhecivel"});
});
test("limites impedem classificação parcial",t=>{
  const leituras=join(reserva,"leituras");
  const antes=fs.statSync(leituras).size;
  const inicio=performance.now();
  assert.deepEqual(consulta("grande.pdf"),{estado:"limite_excedido"});
  assert.equal(fs.statSync(leituras).size,antes);
  t.diagnostic(JSON.stringify({bytes:fs.statSync(join(entrada,"grande.pdf")).size,
    ms:Math.round(performance.now()-inicio),leituras:0,chamadasParser:0}));
});
test("link simbólico para PDF fora da raiz é recusado",t=>{
  const alvo=join(reserva,"externo.pdf"),nome="link.pdf",link=join(entrada,nome);
  arquivo(alvo,fs.readFileSync(join(entrada,"01.pdf")));
  try{fs.symlinkSync(alvo,link,"file");}catch(e){if((e as NodeJS.ErrnoException).code==="EPERM"){t.skip("EPERM ao criar o link real");return;}throw e;}
  remover.push(()=>fs.unlinkSync(link));
  assert.deepEqual(consulta(nome,{arquivos:[{nome,id:id(alvo),sha256:hash(alvo)}]}),{estado:"nao_autorizado"});
});
