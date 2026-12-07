import { randomUUID } from "node:crypto";
import type { HistoricoLocal } from "./historico-local.mts";

type Leitura = Readonly<{ acao: "ler"; caminho: string }>;
type Movimento = Readonly<{ acao: "mover"; origem: string; destino: string }>;
type TarefaRegistrada = Leitura | Movimento;

type TarefaValidada = {
  tarefa: TarefaRegistrada;
  aprovacao?: string;
};

export type Registro = Readonly<
  | {
      tarefa: TarefaRegistrada | null;
      decisao: "bloqueada";
      resultado: "nao_executada";
      motivo: string;
      conteudo?: never;
    }
  | {
      tarefa: TarefaRegistrada;
      decisao: "permitida";
      resultado: "falha";
      motivo: string;
      conteudo?: never;
    }
  | {
      tarefa: TarefaRegistrada;
      decisao: "permitida";
      resultado: "sucesso";
      motivo?: never;
      conteudo?: string;
    }
>;

function caminhoDeArquivoValido(caminho: unknown): caminho is string {
  if (typeof caminho !== "string" || !caminho.startsWith("/") || /[\\\u0000-\u001f\u007f]/u.test(caminho)) {
    return false;
  }

  return caminho.slice(1).split("/").every((segmento) => segmento !== "" && segmento !== "." && segmento !== "..");
}

function campoDeDados(objeto: object, chave: string): unknown {
  return Object.getOwnPropertyDescriptor(objeto, chave)?.value;
}

function validarTarefa(entrada: unknown): TarefaValidada | null {
  if (typeof entrada !== "object" || entrada === null || Array.isArray(entrada)) {
    return null;
  }

  const acao = campoDeDados(entrada, "acao");
  if (acao === "ler") {
    const caminho = campoDeDados(entrada, "caminho");
    return caminhoDeArquivoValido(caminho) ? { tarefa: Object.freeze({ acao, caminho }) } : null;
  }

  if (acao === "mover") {
    const origem = campoDeDados(entrada, "origem");
    const destino = campoDeDados(entrada, "destino");
    const aprovacao = campoDeDados(entrada, "aprovacao");
    if (!caminhoDeArquivoValido(origem) || !caminhoDeArquivoValido(destino)) {
      return null;
    }
    if (aprovacao !== undefined && (typeof aprovacao !== "string" || aprovacao.length === 0)) {
      return null;
    }
    return { tarefa: Object.freeze({ acao, origem, destino }), aprovacao };
  }

  return null;
}

export class MotorDeTarefas {
  readonly #pastasDeLeitura: readonly string[];
  readonly #historicoLocal: HistoricoLocal | undefined;
  readonly #arquivos = new Map<string, string>();
  readonly #aprovacoes = new Map<string, Movimento>();
  readonly #historico: Registro[] = [];

  constructor(
    pastasDeLeitura: readonly string[],
    arquivosIniciais: Readonly<Record<string, string>>,
    historicoLocal?: HistoricoLocal,
  ) {
    if (!pastasDeLeitura.every((pasta) => pasta === "/" || caminhoDeArquivoValido(pasta))) {
      throw new TypeError("As pastas autorizadas devem ter caminhos virtuais absolutos e canônicos.");
    }
    this.#pastasDeLeitura = [...pastasDeLeitura];
    this.#historicoLocal = historicoLocal;

    for (const [caminho, conteudo] of Object.entries(arquivosIniciais)) {
      if (!caminhoDeArquivoValido(caminho) || typeof conteudo !== "string") {
        throw new TypeError("Cada arquivo fictício deve ter um caminho válido e conteúdo de texto.");
      }
      this.#arquivos.set(caminho, conteudo);
    }
  }

  get historico(): readonly Registro[] {
    return [...this.#historico];
  }

  aprovarMovimento(origem: string, destino: string): string {
    if (!caminhoDeArquivoValido(origem) || !caminhoDeArquivoValido(destino)) {
      throw new TypeError("A origem e o destino devem ter caminhos virtuais válidos.");
    }

    const aprovacao = randomUUID();
    this.#aprovacoes.set(aprovacao, { acao: "mover", origem, destino });
    return aprovacao;
  }

  executar(entrada: unknown): Registro {
    let validada: TarefaValidada | null;
    try {
      validada = validarTarefa(entrada);
    } catch {
      validada = null;
    }
    if (validada === null) {
      return this.#bloquear(null, "Ação desconhecida ou tarefa malformada.");
    }

    const { tarefa, aprovacao } = validada;
    if (tarefa.acao === "ler") {
      const autorizada = this.#pastasDeLeitura.some(
        (pasta) => pasta === "/" || tarefa.caminho.startsWith(`${pasta}/`),
      );
      if (!autorizada) {
        return this.#bloquear(tarefa, "O caminho está fora das pastas autorizadas para leitura.");
      }
    } else {
      const movimento = aprovacao === undefined ? undefined : this.#aprovacoes.get(aprovacao);
      if (aprovacao === undefined || movimento?.origem !== tarefa.origem || movimento?.destino !== tarefa.destino) {
        return this.#bloquear(tarefa, "O movimento requer uma aprovação válida para esta origem e este destino.");
      }
      // A aprovação vale para uma tentativa, inclusive quando o executor falha.
      this.#aprovacoes.delete(aprovacao);
    }

    let conteudo: string;
    try {
      conteudo = this.#lerArquivo(tarefa.acao === "ler" ? tarefa.caminho : tarefa.origem);
      if (tarefa.acao === "mover" && this.#arquivos.has(tarefa.destino)) {
        throw new Error("O destino fictício já contém um arquivo.");
      }
    } catch (erro) {
      const motivo = erro instanceof Error ? erro.message : "O executor fictício falhou.";
      return this.#registrar({ tarefa, decisao: "permitida", resultado: "falha", motivo });
    }

    if (tarefa.acao === "ler") {
      return this.#registrar({ tarefa, decisao: "permitida", resultado: "sucesso", conteudo });
    }

    const movimento = this.#registrar({ tarefa, decisao: "permitida", resultado: "sucesso" });
    this.#arquivos.set(tarefa.destino, conteudo);
    this.#arquivos.delete(tarefa.origem);
    return movimento;
  }

  #lerArquivo(caminho: string): string {
    const conteudo = this.#arquivos.get(caminho);
    if (conteudo === undefined) {
      throw new Error("Arquivo fictício não encontrado.");
    }
    return conteudo;
  }

  #bloquear(tarefa: TarefaRegistrada | null, motivo: string): Registro {
    return this.#registrar({ tarefa, decisao: "bloqueada", resultado: "nao_executada", motivo });
  }

  #registrar(registro: Registro): Registro {
    this.#historicoLocal?.registrar(registro.tarefa?.acao ?? "desconhecida", registro.decisao, registro.resultado);
    Object.freeze(registro);
    this.#historico.push(registro);
    return registro;
  }
}
