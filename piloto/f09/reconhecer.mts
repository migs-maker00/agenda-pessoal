import { spawnSync } from "node:child_process";
import { userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function reconhecerPdf(pedido: string) {
  const valor = process.env.JARVIS_F09_AUTORIZACAO;
  if (!valor || valor.length > 16384) return {estado:"nao_autorizado"};
  let autorizacao: unknown;
  try { autorizacao = JSON.parse(valor); }
  catch { return {estado:"nao_autorizado"}; }
  if (typeof autorizacao !== "object" || autorizacao === null ||
      !("ativo" in autorizacao) || autorizacao.ativo !== true ||
      !("operacao" in autorizacao) || autorizacao.operacao !== "reconhecer-pdf-nexus")
    return {estado:"nao_autorizado"};

  try {
    const python = join(userInfo().homedir, ".cache", "codex-runtimes", "codex-primary-runtime",
      "dependencies", "python", "python.exe");
    const script = fileURLToPath(new URL("./reconhecer.py", import.meta.url));
    const p = spawnSync(python, ["-I","-B",script], {
      input:JSON.stringify({pedido,autorizacao}), encoding:"utf8", timeout:8000, maxBuffer:16384,
      windowsHide:true, env:{SystemRoot:process.env.SystemRoot},
    });
    if (p.error || p.status !== 0) return {estado:"indisponivel"};
    return JSON.parse(p.stdout);
  } catch { return {estado:"indisponivel"}; }
}
