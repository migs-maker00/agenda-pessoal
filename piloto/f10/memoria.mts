import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { identificar, normalizar, type Projeto } from "../../simulacao/jarvis-f01/projetos-autorizados.mts";

const pasta = fileURLToPath(new URL("../../.memoria-f10", import.meta.url));
const limiteEntrada = 32 * 1024;
// O envelope persistido também contém a versão e o nome do projeto.
const limiteRegistro = 64 * 1024;
export type Resumo = { ultimoAvanco: string; decisao: string; proximoPasso: string };

function temCampos(valor: unknown, campos: string[]): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor) &&
    Object.keys(valor).length === campos.length && campos.every(campo => Object.hasOwn(valor, campo));
}

function resumoValido(valor: unknown): valor is Resumo {
  return temCampos(valor, ["ultimoAvanco", "decisao", "proximoPasso"]) &&
    Object.values(valor).every(v => typeof v === "string" && v.trim().length > 0 && v.length <= 2000);
}

function ausente(erro: unknown) {
  return (erro as NodeJS.ErrnoException)?.code === "ENOENT";
}

function verificarPasta(criar: boolean) {
  const pai = dirname(pasta);
  if (fs.realpathSync.native(pai) !== pai) throw Error("Diretório redirecionado");
  if (criar) {
    try { fs.mkdirSync(pasta); }
    catch (erro) { if ((erro as NodeJS.ErrnoException).code !== "EEXIST") throw erro; }
  }
  const atributos = fs.lstatSync(pasta, {throwIfNoEntry:false});
  if (!atributos) return false;
  if (!atributos.isDirectory() || fs.realpathSync.native(pasta) !== pasta) throw Error("Diretório inválido");
  return true;
}

function ler(caminho: string, projeto: Projeto): Resumo | undefined {
  const info = fs.lstatSync(caminho, {bigint:true, throwIfNoEntry:false});
  if (!info) return;
  if (!info.isFile() || info.nlink !== 1n || info.size > BigInt(limiteRegistro)) throw Error("Registro inválido");
  const fd = fs.openSync(caminho, "r");
  try {
    const aberto = fs.fstatSync(fd, {bigint:true});
    if (aberto.ino !== info.ino || aberto.dev !== info.dev) throw Error("Registro substituído");
    const texto = new TextDecoder("utf-8", {fatal:true}).decode(fs.readFileSync(fd));
    const registro: unknown = JSON.parse(texto);
    if (!temCampos(registro, ["versao", "projeto", "resumo"]) || registro.versao !== 1 ||
        registro.projeto !== projeto || !resumoValido(registro.resumo)) throw Error("Registro inválido");
    return registro.resumo;
  } finally { fs.closeSync(fd); }
}

async function receberResumo() {
  if (process.stdin.isTTY) return;
  const partes: Buffer[] = [];
  let tamanho = 0;
  for await (const parte of process.stdin) {
    tamanho += parte.length;
    if (tamanho > limiteEntrada) return;
    partes.push(parte);
  }
  const valor: unknown = JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(Buffer.concat(partes)));
  if (resumoValido(valor)) return valor;
}

function adquirirTrava(trava: string): number | undefined {
  const { O_CREAT, O_EXCL, O_RDWR, UV_FS_O_TEMPORARY } = fs.constants;
  if (process.platform !== "win32" || !UV_FS_O_TEMPORARY) throw Error("Trava indisponível");
  const flags = O_CREAT | O_EXCL | O_RDWR | UV_FS_O_TEMPORARY;
  try { return fs.openSync(trava, flags); }
  catch (erro) {
    if ((erro as NodeJS.ErrnoException).code !== "EEXIST") throw erro;
  }
  // Compatibilidade com o arquivo vazio criado com "wx" pela primeira F10.
  // FileShare.None impede a recuperação enquanto um gravador ainda tem o arquivo aberto.
  const info = fs.lstatSync(trava,{bigint:true,throwIfNoEntry:false});
  if (info) {
    if (!info.isFile() || info.size !== 0n || info.nlink !== 1n) throw Error("Trava inválida");
    const sistema = process.env.SystemRoot;
    if (!sistema) throw Error("Sistema indisponível");
    const comando = `try {
      $f = [IO.FileStream]::new($env:JARVIS_TRAVA, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite,
                               [IO.FileShare]::None, 1, [IO.FileOptions]::DeleteOnClose)
      $f.Dispose()
    } catch {
      $codigo = $_.Exception.GetBaseException().HResult -band 65535
      if ($codigo -eq 32 -or $codigo -eq 5) { exit 2 }
      if ($codigo -ne 2) { exit 1 }
    }`;
    const p = spawnSync(join(sistema,"System32/WindowsPowerShell/v1.0/powershell.exe"),
      ["-NoProfile","-NonInteractive","-Command",comando], {
        env:{...process.env,JARVIS_TRAVA:trava},timeout:5000,windowsHide:true,stdio:"ignore",
      });
    if (p.status === 2) return;
    if (p.status !== 0) throw Error("Falha ao verificar trava");
  }
  try { return fs.openSync(trava, flags); }
  catch (erro) {
    if ((erro as NodeJS.ErrnoException).code !== "EEXIST") throw erro;
    return;
  }
}

function gravar(caminho: string, projeto: Projeto, resumo: Resumo) {
  const fd = adquirirTrava(caminho + ".lock");
  if (fd === undefined) return {estado:"memoria_ocupada"};
  try {
    ler(caminho, projeto); // Um registro inválido deve ser preservado para diagnóstico.
    // Só o dono da trava pode descartar a preparação interrompida deste projeto.
    const temporario = caminho + ".tmp";
    const sobra = fs.lstatSync(temporario,{bigint:true,throwIfNoEntry:false});
    if (sobra) {
      if (!sobra.isFile() || sobra.nlink !== 1n) throw Error("Temporário inválido");
      fs.unlinkSync(temporario);
    }
    const saida = fs.openSync(temporario, "wx");
    try {
      try {
        fs.writeFileSync(saida, JSON.stringify({versao:1, projeto, resumo}) + "\n");
        fs.fsyncSync(saida);
      } finally { fs.closeSync(saida); }
      fs.renameSync(temporario, caminho);
    } finally {
      try { fs.unlinkSync(temporario); } catch (erro) { if (!ausente(erro)) throw erro; }
    }
  } finally {
    fs.closeSync(fd);
  }
  return {estado:"sucesso", projeto, gravado:true};
}

export function gravarResumoConfirmado(projeto: Projeto, resumo: Resumo) {
  if (identificar(projeto) !== projeto || !resumoValido(resumo)) return {estado:"resumo_invalido"};
  try {
    verificarPasta(true);
    return gravar(join(pasta, projeto + ".json"), projeto, resumo);
  } catch { return {estado:"armazenamento_indisponivel", projeto}; }
}

export async function consultarMemoria(args: string[]) {
  const pedido = /^(?:jarvis,\s*)(onde paramos|grave o resumo) (?:no|na|do|da) ([a-z0-9]+)[?!.]?$/u.exec(normalizar(args[0] ?? ""));
  if (!pedido) return {estado:"fora_do_escopo"};
  const projeto = identificar(pedido[2]);
  if (!projeto) return {estado:"projeto_desconhecido"};
  const escrita = pedido[1] === "grave o resumo";
  if (escrita && args.length === 1) return {estado:"confirmacao_necessaria", projeto};
  if (escrita ? args.length !== 2 || args[1] !== "--confirmar" : args.length !== 1)
    return {estado:"fora_do_escopo"};

  if (escrita) {
    let resumo: Resumo | undefined;
    try { resumo = await receberResumo(); } catch { /* entrada inválida */ }
    if (!resumo) return {estado:"resumo_invalido"};
    return gravarResumoConfirmado(projeto, resumo);
  }
  try {
    const caminho = join(pasta, projeto + ".json");
    if (verificarPasta(false)) {
      const salvo = ler(caminho, projeto);
      if (salvo) return {estado:"sucesso", projeto, resumo:salvo};
    }
    return {estado:"sem_registro", projeto};
  } catch { return {estado:"armazenamento_indisponivel", projeto}; }
}
