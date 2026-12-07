import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { interpretar } from "../../simulacao/jarvis-f01/consulta-projeto.mts";

const script = fileURLToPath(new URL("./metadados-windows.ps1", import.meta.url));
const fixture = fileURLToPath(new URL("../../simulacao/jarvis-f01/.dados-teste-f03/f07", import.meta.url));
const temporarios = join(dirname(fixture), "runtime-f07");
type Estado = "fora_do_escopo" | "esclarecer" | "nao_autorizado" | "revogado" | "indisponivel";
type Resposta = { estado: Estado } | { estado: "sucesso"; arquivos: {nome: string; extensao: string}[] };

function consultar(texto: string, ficticio: boolean, medir?: (n: number, etapa: string) => void): Resposta {
  const pedido = interpretar(texto);
  if (pedido.estado !== "listar") return pedido;
  if (!pedido.nomes.length) return { estado: "esclarecer" };
  if (!pedido.nomes.every(nome => nome === "nexus")) return { estado: "fora_do_escopo" };
  if (process.platform !== "win32") return { estado: "indisponivel" };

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
  if (p.status !== 0 || p.error || p.stderr) return { estado: "indisponivel" };
  try {
    const { enumeracoes, etapa, ...resposta } = JSON.parse(p.stdout);
    if (ficticio) medir?.(enumeracoes, etapa);
    return resposta as Resposta;
  } catch { return { estado: "indisponivel" }; }
}

export function consultarFicticio(texto: string, medir?: (n: number, etapa: string) => void) {
  return consultar(texto, true, medir);
}

if (import.meta.main) {
  const resposta = process.argv.length === 3 ? consultar(process.argv[2], false) : { estado: "fora_do_escopo" };
  console.log(JSON.stringify(resposta));
  if (resposta.estado !== "sucesso") process.exitCode = 1;
}
