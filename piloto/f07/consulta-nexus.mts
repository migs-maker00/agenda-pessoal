import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { interpretar } from "../../simulacao/jarvis-f01/consulta-projeto.mts";
import { decodificar, emitirDiagnostico, type Codigo, type Etapa } from "./diagnostico.mts";

const script = fileURLToPath(new URL("./metadados-windows.ps1", import.meta.url));
const fixture = fileURLToPath(new URL("../../simulacao/jarvis-f01/.dados-teste-f03/f07", import.meta.url));
const temporarios = join(dirname(fixture), "runtime-f07");
type Estado = "fora_do_escopo" | "esclarecer" | "nao_autorizado" | "revogado" | "indisponivel";
type Resposta = { estado: Estado } | { estado: "sucesso"; arquivos: {nome: string; extensao: string}[] };

function consultar(texto: string, ficticio: boolean, medir?: (n: number, etapa: string) => void,
    relatar?: (codigo: Codigo, etapa: Etapa) => void): Resposta {
  function recusar(estado: Estado, codigo: Codigo, etapa: Etapa): Resposta {
    relatar?.(codigo, etapa);
    return {estado};
  }
  const pedido = interpretar(texto);
  if (pedido.estado !== "listar" || !pedido.nomes.every(nome => nome === "nexus"))
    return recusar("fora_do_escopo","fora_do_escopo","pedido");
  if (!pedido.nomes.length) return recusar("esclarecer","esclarecer","pedido");
  if (process.platform !== "win32") return recusar("indisponivel","leitor_indisponivel","processo");

  const instalado = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
  const exe = ficticio ? process.env.F07_PWSH_TESTE ?? instalado : instalado;
  const p = spawnSync(exe, ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", script,
    ...(ficticio ? ["-Ficticio"] : [])], {
    cwd: dirname(script), input: "", encoding: "utf8", windowsHide: true,
    timeout: 20000, maxBuffer: 1024 * 1024,
    env: { SystemRoot: process.env.SystemRoot, PATH: dirname(exe), TEMP: temporarios,
      TMP: temporarios, DOTNET_EnableDiagnostics: "0", POWERSHELL_TELEMETRY_OPTOUT: "1",
      PSModuleAnalysisCachePath: "NUL" },
  });
  if (p.status !== 0 || p.error || p.stderr) {
    const erro = (p.error as NodeJS.ErrnoException | undefined)?.code;
    const codigo = erro === "ENOENT" ? "leitor_indisponivel" :
      erro === "ETIMEDOUT" ? "tempo_esgotado" : "processo_interrompido";
    return recusar("indisponivel",codigo,"processo");
  }
  const resposta = decodificar(p.stdout);
  if (!resposta) return recusar("indisponivel","resposta_invalida","processo");
  const { estado, etapa, enumeracoes } = resposta;
  if (ficticio) medir?.(enumeracoes, etapa);
  if (estado === "sucesso") return {estado, arquivos:resposta.arquivos};
  if (estado !== "indisponivel") return recusar(estado,estado,etapa);
  const codigo = etapa === "inventario" ? "inventario_interrompido" :
    etapa === "identidade" ? "raiz_indisponivel" : etapa === "inicio" ? "inicializacao" : "cadastro_indisponivel";
  return recusar(estado,codigo,etapa);
}

export function consultarFicticio(texto: string, medir?: (n: number, etapa: string) => void) {
  return consultar(texto, true, medir);
}

if (import.meta.main) {
  const resposta = consultar(process.argv.length === 3 ? process.argv[2] : "", false, undefined, emitirDiagnostico);
  console.log(JSON.stringify(resposta));
  if (resposta.estado !== "sucesso") process.exitCode = 1;
}
