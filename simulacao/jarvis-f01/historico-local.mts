import { randomUUID } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

type Acao = "ler" | "mover" | "desconhecida";
type Desfecho =
  | { decisao: "bloqueada"; resultado: "nao_executada" }
  | { decisao: "permitida"; resultado: "sucesso" | "falha" };

export type RegistroPersistido = Readonly<{
  idTarefa: string;
  horario: string;
  acao: Acao;
} & Desfecho>;

const versao = 1;
const nomeArquivo = "historico.json";
const marcaDeGravacao = /^\.historico-gravacao-(\d+)-[0-9a-f-]{36}$/u;
const formatoId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function validarDiretorio(diretorio: string): string {
  const raiz = fileURLToPath(new URL(".", import.meta.url));
  const solicitado = resolve(diretorio);
  const caminhoRelativo = relative(raiz, solicitado);
  if (caminhoRelativo === ".." || caminhoRelativo.startsWith(`..${sep}`) || isAbsolute(caminhoRelativo)) {
    throw new Error("O diretório do histórico deve ficar dentro da pasta da simulação.");
  }

  const real = realpathSync(solicitado);
  if (relative(solicitado, real) !== "" || !lstatSync(real).isDirectory()) {
    throw new Error("O histórico exige um diretório local sem redirecionamento.");
  }
  return real;
}

function objeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function registroValido(valor: unknown): valor is RegistroPersistido {
  if (!objeto(valor) || Object.keys(valor).length !== 5) {
    return false;
  }
  const { idTarefa, horario, acao, decisao, resultado } = valor;
  if (typeof idTarefa !== "string" || !formatoId.test(idTarefa) || typeof horario !== "string") {
    return false;
  }
  const instante = Date.parse(horario);
  if (!Number.isFinite(instante) || new Date(instante).toISOString() !== horario) {
    return false;
  }
  if (acao !== "ler" && acao !== "mover" && acao !== "desconhecida") {
    return false;
  }
  return decisao === "bloqueada"
    ? resultado === "nao_executada"
    : acao !== "desconhecida" && decisao === "permitida" && (resultado === "sucesso" || resultado === "falha");
}

function lerDocumento(json: string): RegistroPersistido[] {
  let documento: unknown;
  try {
    documento = JSON.parse(json);
  } catch (causa) {
    throw new Error("Histórico local inválido: JSON malformado.", { cause: causa });
  }

  if (!objeto(documento) || Object.keys(documento).length !== 2 || documento.versao !== versao
      || !Array.isArray(documento.registros)) {
    throw new Error("Histórico local inválido: formato ou versão incompatível.");
  }

  const registros: RegistroPersistido[] = [];
  const ids = new Set<string>();
  for (const valor of documento.registros) {
    if (!registroValido(valor) || ids.has(valor.idTarefa)) {
      throw new Error("Histórico local inválido: registro de tarefa inválido ou duplicado.");
    }
    ids.add(valor.idTarefa);
    registros.push(valor);
  }
  return registros;
}

function codigoDoErro(erro: unknown): unknown {
  return erro instanceof Error && "code" in erro ? erro.code : undefined;
}

function processoAtivo(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (erro) {
    if (codigoDoErro(erro) === "ESRCH") {
      return false;
    }
    // Sem acesso ao processo, trate a marca como ativa.
    return true;
  }
}

export class HistoricoLocal {
  readonly #diretorio: string;
  readonly #arquivo: string;

  constructor(diretorio: string) {
    this.#diretorio = validarDiretorio(diretorio);
    this.#arquivo = join(this.#diretorio, nomeArquivo);
    this.#ler();
  }

  get registros(): readonly RegistroPersistido[] {
    return this.#ler();
  }

  registrar(acao: Acao, decisao: Desfecho["decisao"], resultado: Desfecho["resultado"]): void {
    const registro = {
      idTarefa: randomUUID(),
      horario: new Date().toISOString(),
      acao,
      decisao,
      resultado,
    };
    if (!registroValido(registro)) {
      throw new TypeError("Registro de tarefa inválido para o histórico local.");
    }

    validarDiretorio(this.#diretorio);
    const nomeMarca = `.historico-gravacao-${process.pid}-${randomUUID()}`;
    const marca = join(this.#diretorio, nomeMarca);
    try {
      mkdirSync(marca);
    } catch (causa) {
      throw new Error("Não foi possível salvar o histórico local.", { cause: causa });
    }

    try {
      // Publique a marca antes de procurar concorrentes. Marcas de processos encerrados são ignoradas.
      for (const nome of readdirSync(this.#diretorio)) {
        const outraMarca = marcaDeGravacao.exec(nome);
        if (nome !== nomeMarca && outraMarca && processoAtivo(Number(outraMarca[1]))) {
          throw new Error("Não foi possível salvar o histórico local: outra gravação está em andamento.");
        }
      }
      const registros = this.#ler();
      registros.push(registro);
      this.#substituir(registros);
    } finally {
      try {
        rmdirSync(marca);
      } catch {
        // A limpeza não muda se o JSON foi gravado ou preservado.
      }
    }
  }

  #ler(): RegistroPersistido[] {
    validarDiretorio(this.#diretorio);
    const metadados = lstatSync(this.#arquivo, { throwIfNoEntry: false });
    if (!metadados) {
      return [];
    }
    if (!metadados.isFile() || metadados.nlink !== 1) {
      throw new Error("Histórico local inválido: esperado um arquivo JSON sem redirecionamento.");
    }
    return lerDocumento(readFileSync(this.#arquivo, "utf8"));
  }

  #substituir(registros: readonly RegistroPersistido[]): void {
    const temporario = join(this.#diretorio, `.${nomeArquivo}.${randomUUID()}.tmp`);
    let criado = false;
    try {
      const descritor = openSync(temporario, "wx");
      criado = true;
      try {
        writeFileSync(descritor, `${JSON.stringify({ versao, registros }, null, 2)}\n`, "utf8");
        fsyncSync(descritor);
      } finally {
        closeSync(descritor);
      }
      renameSync(temporario, this.#arquivo);
      criado = false;
    } catch (causa) {
      throw new Error("Não foi possível salvar o histórico local.", { cause: causa });
    } finally {
      if (criado) {
        try {
          unlinkSync(temporario);
        } catch {
          // Uma sobra de gravação jamais é lida como histórico.
        }
      }
    }
  }
}
