import { createHash, randomUUID } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";

const etapasCadastro = ["cadastro", "acl-arquivo", "acl-pasta", "acl-pai", "acl-ancestral", "conteudo"] as const;
type Cadastro = typeof etapasCadastro[number];
type Registro = Record<string, unknown>;
function objeto(v: unknown): v is Registro {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function chaves(v: Registro, campos: string[]) {
  return Object.keys(v).length === campos.length && campos.every(c => Object.hasOwn(v, c));
}
function arquivo(v: unknown): v is {nome: string; extensao: string} {
  return objeto(v) && chaves(v, ["nome","extensao"]) && typeof v.nome === "string" &&
    v.nome.length > 0 && v.nome.length <= 255 && !/[\\/:*?"<>|\x00-\x1f]/u.test(v.nome) &&
    !v.nome.startsWith(".") && !/[. ]$/u.test(v.nome) && typeof v.extensao === "string" &&
    v.extensao === extname(v.nome).toLowerCase();
}

export function decodificar(texto: string) {
  let v: unknown;
  try { v = JSON.parse(texto); } catch { return; }
  if (!objeto(v)) return;
  const {estado,etapa,enumeracoes,arquivos} = v;
  const campos = ["estado","etapa","enumeracoes"];
  if (estado === "sucesso") {
    if (chaves(v,[...campos,"arquivos"]) && etapa === "inventario" && enumeracoes === 1 &&
        Array.isArray(arquivos) && arquivos.every(arquivo))
      return {estado,etapa,enumeracoes,arquivos} as const;
    return;
  }
  if (!chaves(v,campos)) return;
  if (estado === "indisponivel") {
    if (enumeracoes === 0 && etapasCadastro.some(e => e === etapa))
      return {estado,etapa: etapa as Cadastro,enumeracoes} as const;
    if ((etapa === "inicio" || etapa === "identidade") && enumeracoes === 0 ||
        etapa === "inventario" && enumeracoes === 1)
      return {estado,etapa,enumeracoes} as const;
  }
  if (enumeracoes !== 0) return;
  if (estado === "revogado" && etapa === "conteudo") return {estado,etapa,enumeracoes} as const;
  if (estado === "nao_autorizado" && etapasCadastro.some(e => e === etapa))
    return {estado,etapa: etapa as Cadastro,enumeracoes} as const;
}

const leitor = "metadados-windows.ps1";
const cli = "consulta-nexus.mts";
const eventos = {
  fora_do_escopo: ["Pedido fora do escopo.", "bloqueio",cli,"consultar"],
  esclarecer: ["Indique o projeto da consulta.", "pedido",cli,"consultar"],
  nao_autorizado: ["O cadastro não permite esta consulta.", "bloqueio",leitor,"<script>"],
  revogado: ["A autorização foi revogada.", "bloqueio",leitor,"<script>"],
  leitor_indisponivel: ["Não foi possível iniciar o leitor.", "anterior_a_confirmacao",cli,"consultar"],
  tempo_esgotado: ["O leitor excedeu o prazo.", "sem_confirmacao",cli,"consultar"],
  processo_interrompido: ["O leitor terminou sem resposta confiável.", "sem_confirmacao",cli,"consultar"],
  resposta_invalida: ["O leitor devolveu uma resposta inválida.", "sem_confirmacao",cli,"consultar"],
  inicializacao: ["O leitor não conseguiu iniciar a consulta.", "anterior_a_confirmacao",leitor,"<script>"],
  cadastro_indisponivel: ["Não foi possível verificar o cadastro.", "anterior_a_confirmacao",leitor,"<script>"],
  raiz_indisponivel: ["Não foi possível confirmar a pasta autorizada.", "anterior_a_confirmacao",leitor,"<script>"],
  inventario_interrompido: ["A listagem falhou após a confirmação da autorização.", "posterior_a_confirmacao",leitor,"<script>"],
} as const;
export type Codigo = keyof typeof eventos;
export type Etapa = Cadastro | "pedido" | "processo" | "inicio" | "identidade" | "inventario";

// Ordem fixa. Cada componente contribui com exatamente 32 bytes para o hash final.
function versaoLocal(): string {
  const hash = createHash("sha256");
  const componentes = ["./consulta-nexus.mts", "./metadados-windows.ps1", "./diagnostico.mts",
    "../../simulacao/jarvis-f01/consulta-projeto.mts", "../../simulacao/jarvis-f01/listar-arquivos.mts",
    "../../simulacao/jarvis-f01/projetos-autorizados.mts"];
  try {
    for (const componente of componentes) {
      const caminho = fileURLToPath(new URL(componente, import.meta.url));
      if (realpathSync.native(caminho) !== caminho) return "desconhecida";
      const esperado = lstatSync(caminho,{bigint:true});
      if (!esperado.isFile() || esperado.nlink !== 1n) return "desconhecida";
      const fd = openSync(caminho,"r");
      try {
        const aberto = fstatSync(fd,{bigint:true});
        if (aberto.dev !== esperado.dev || aberto.ino !== esperado.ino) return "desconhecida";
        const digest = createHash("sha256").update(readFileSync(fd)).digest();
        if (fstatSync(fd,{bigint:true}).ctimeNs !== aberto.ctimeNs) return "desconhecida";
        hash.update(digest);
      } finally { closeSync(fd); }
    }
    return "fingerprint-codigo-sha256:" + hash.digest("hex");
  } catch { return "desconhecida"; }
}

export function emitirDiagnostico(codigo: Codigo, etapa: Etapa) {
  const [mensagem,classe,arquivo,funcao] = eventos[codigo];
  const id = randomUUID();
  const relatorio = {schema:1,id,codigo,classe,etapa,componente:"consulta-nexus",arquivo,funcao,versao:versaoLocal()};
  process.stderr.write(mensagem + " [" + id + "]\n" + JSON.stringify(relatorio) + "\n");
}
