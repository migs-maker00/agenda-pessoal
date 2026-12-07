import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { interpretar } from "../../simulacao/jarvis-f01/consulta-projeto.mts";

const script = fileURLToPath(new URL("./metadados-windows.ps1", import.meta.url));
const fixture = fileURLToPath(new URL("../../simulacao/jarvis-f01/.dados-teste-f03/f07", import.meta.url));
const ambienteFicticio = { cadastro: join(fixture, "nexus.json"), raiz: join(fixture, "nexus") };
const ambienteReal = { cadastro: "D:\\JarvisLocal\\F07\\nexus.json", raiz: "D:\\Arquivos de Programas\\ChatGPT\\Nexus" };
type Estado = "fora_do_escopo" | "esclarecer" | "nao_autorizado" | "revogado" | "indisponivel";
type Resposta = { estado: Estado } | { estado: "sucesso"; arquivos: {nome: string; extensao: string}[] };

function consultar(texto: string, ficticio: boolean, digest?: string, medir?: (n: number) => void): Resposta {
  const pedido = interpretar(texto);
  if (pedido.estado !== "listar") return pedido;
  if (!pedido.nomes.length) return { estado: "esclarecer" };
  if (!pedido.nomes.every(nome => nome === "nexus")) return { estado: "fora_do_escopo" };
  if (process.platform !== "win32") return { estado: "indisponivel" };
  if (ficticio && !/^[a-f0-9]{64}$/.test(digest ?? "")) return { estado: "nao_autorizado" };

  const instalado = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
  const exe = ficticio ? process.env.F07_PWSH_TESTE ?? instalado : instalado;
  const local = ficticio ? ambienteFicticio : ambienteReal;
  const p = spawnSync(exe, ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", script,
    ...(ficticio ? ["-Ficticio"] : [])], {
    cwd: dirname(script), input: ficticio ? digest : "", encoding: "utf8", windowsHide: true,
    timeout: 20000, maxBuffer: 1024 * 1024,
    env: { SystemRoot: process.env.SystemRoot, PATH: dirname(exe), TEMP: dirname(local.cadastro),
      TMP: dirname(local.cadastro), DOTNET_EnableDiagnostics: "0", POWERSHELL_TELEMETRY_OPTOUT: "1",
      PSModuleAnalysisCachePath: "NUL" },
  });
  if (p.status !== 0 || p.error || p.stderr) return { estado: "indisponivel" };
  try {
    const { enumeracoes, ...resposta } = JSON.parse(p.stdout);
    if (ficticio) medir?.(enumeracoes);
    return resposta as Resposta;
  } catch { return { estado: "indisponivel" }; }
}

export function consultarFicticio(texto: string, digestAprovado: string, medir?: (n: number) => void) {
  return consultar(texto, true, digestAprovado, medir);
}

if (import.meta.main) {
  const resposta = process.argv.length === 3 ? consultar(process.argv[2], false) : { estado: "fora_do_escopo" };
  console.log(JSON.stringify(resposta));
  if (resposta.estado !== "sucesso") process.exitCode = 1;
}
