import { listarArquivos } from "./listar-arquivos.mts";
import { identificar, normalizar, raizAutorizada, type Projeto } from "./projetos-autorizados.mts";

type Intencao = { estado: "listar"; nomes: string[] } | { estado: "fora_do_escopo" };

export function interpretar(texto: string): Intencao {
  const pedido = normalizar(texto).replace(/^jarvis,\s*/, "").replace(/[.!?]$/, "").trimEnd();
  const acao = /^(?:da uma olhada nos arquivos|(?:lista|liste|listar|inventarie|inventariar)(?: os)? arquivos)(?: (?:do|da|de) (.+))?$/u.exec(pedido);
  if (!acao) return { estado: "fora_do_escopo" };
  const nomes = acao[1]?.split(/ (?:e|ou) /u) ?? [];
  if (!nomes.every((nome) => /^[a-z0-9]+$/u.test(nome))) return { estado: "fora_do_escopo" };
  return { estado: "listar", nomes };
}

export function consultarProjeto(texto: string, listar = listarArquivos) {
  const pedido = interpretar(texto);
  if (pedido.estado !== "listar") return pedido;
  const projetos = new Set<Projeto>();
  for (const nome of pedido.nomes) {
    const projeto = identificar(nome);
    if (!projeto) return { estado: "desconhecido" } as const;
    if (!raizAutorizada(projeto)) return { estado: "nao_autorizado" } as const;
    projetos.add(projeto);
  }
  if (projetos.size !== 1) {
    const pergunta = projetos.size ? `Você quer listar ${[...projetos].join(" ou ")}?` : "Qual projeto você quer listar?";
    return { estado: "esclarecer", pergunta } as const;
  }
  const [projeto] = projetos;
  return listar(projeto);
}

if (import.meta.main) {
  const resultado = process.argv.length === 3
    ? consultarProjeto(process.argv[2])
    : { estado: "fora_do_escopo" };
  console.log(JSON.stringify(resultado));
  if (resultado.estado !== "sucesso") process.exitCode = 1;
}
