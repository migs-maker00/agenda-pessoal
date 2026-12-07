import { lstatSync, readdirSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { raizAutorizada, type Projeto } from "./projetos-autorizados.mts";

const atalhos = new Set([".lnk", ".url", ".website", ".pif", ".scf", ".appref-ms"]);
type Listagem = { estado: "sucesso"; projeto: Projeto; arquivos: { nome: string; extensao: string }[] }
  | { estado: "nao_autorizado" | "indisponivel" };

export function listarArquivos(projeto: Projeto): Listagem {
  const raiz = raizAutorizada(projeto);
  if (!raiz) return { estado: "nao_autorizado" };
  try {
    const ancestrais = [raiz];
    for (let p = raiz; dirname(p) !== p;) {
      p = dirname(p);
      ancestrais.push(p);
    }
    if (!ancestrais.reverse().every((p) => lstatSync(p).isDirectory())) {
      return { estado: "indisponivel" };
    }
    const arquivos = [];
    for (const nome of readdirSync(raiz).sort()) {
      const extensao = extname(nome).toLowerCase();
      if (atalhos.has(extensao)) continue;
      const item = lstatSync(join(raiz, nome));
      if (item.isFile() && item.nlink === 1) arquivos.push({ nome, extensao });
    }
    return { estado: "sucesso", projeto, arquivos };
  } catch {
    return { estado: "indisponivel" };
  }
}
