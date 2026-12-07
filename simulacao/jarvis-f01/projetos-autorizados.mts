import { join } from "node:path";
import { fileURLToPath } from "node:url";

const base = fileURLToPath(new URL("./.dados-teste-f03/f06/", import.meta.url));
const cadastro = [
  { nome: "Jarvis", apelidos: ["North"], pasta: "jarvis", autorizado: true },
  { nome: "Nexus", apelidos: [], pasta: "nexus", autorizado: true },
  { nome: "CriptoLab", apelidos: [], pasta: "criptolab", autorizado: false },
] as const;

export type Projeto = (typeof cadastro)[number]["nome"];

export function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/gu, " ");
}

const porNome = new Map<string, Projeto>();
for (const projeto of cadastro) {
  for (const nome of [projeto.nome, ...projeto.apelidos]) {
    const chave = normalizar(nome);
    if (porNome.has(chave)) throw new Error("Apelido duplicado no cadastro.");
    porNome.set(chave, projeto.nome);
  }
}

export function identificar(nome: string): Projeto | undefined {
  return porNome.get(normalizar(nome));
}

export function raizAutorizada(nome: Projeto): string | undefined {
  const projeto = cadastro.find((item) => item.nome === nome);
  if (projeto?.autorizado) return join(base, projeto.pasta);
}
