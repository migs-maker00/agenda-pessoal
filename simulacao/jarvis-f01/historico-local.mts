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

export type ResultadoInventario = "sucesso" | "bloqueio" | "falha";

export type RegistroInventario = Readonly<{
  acao: "inventariar";
  resultado: ResultadoInventario;
}>;

type DocumentoHistorico =
  | { versao: 1; registros: RegistroPersistido[] }
  | { versao: 2; registros: RegistroPersistido[]; inventarios: RegistroInventario[] };

const nomeArquivo = "historico.json";
const raizSimulacao = fileURLToPath(new URL(".", import.meta.url));
const pastaDeDadosDoInventario = join(raizSimulacao, ".dados-teste-f03");
export const entradaAutorizadaDoInventario = join(pastaDeDadosDoInventario, "entrada");
const marcaDeGravacao = /^\.historico-gravacao-(\d+)-[0-9a-f-]{36}$/u;
const formatoId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function ficaDentro(raiz: string, pasta: string): boolean {
  const caminho = relative(raiz, pasta);
  return caminho !== ".." && !caminho.startsWith(`..${sep}`) && !isAbsolute(caminho);
}

function validarDiretorio(diretorio: string): string {
  const solicitado = resolve(diretorio);
  if (!ficaDentro(raizSimulacao, solicitado)) {
    throw new Error("O diretório do histórico deve ficar dentro da pasta da simulação.");
  }
  if (ficaDentro(entradaAutorizadaDoInventario, solicitado)) {
    throw new Error("O histórico local deve ficar fora da entrada do inventário.");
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

function inventarioValido(valor: unknown): valor is RegistroInventario {
  return objeto(valor)
    && Object.keys(valor).length === 2
    && Object.hasOwn(valor, "acao")
    && Object.hasOwn(valor, "resultado")
    && valor.acao === "inventariar"
    && (valor.resultado === "sucesso" || valor.resultado === "bloqueio" || valor.resultado === "falha");
}

function lerDocumento(json: string): DocumentoHistorico {
  let documento: unknown;
  try {
    documento = JSON.parse(json);
  } catch (causa) {
    throw new Error("Histórico local inválido: JSON malformado.", { cause: causa });
  }

  if (!objeto(documento) || !Object.hasOwn(documento, "versao")
      || !Object.hasOwn(documento, "registros") || !Array.isArray(documento.registros)) {
    throw new Error("Histórico local inválido: esperado um documento com registros.");
  }
  const { versao } = documento;
  if ((versao !== 1 && versao !== 2) || Object.keys(documento).length !== (versao === 1 ? 2 : 3)) {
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
  if (versao === 1) {
    return { versao, registros };
  }
  const { inventarios } = documento;
  if (!Object.hasOwn(documento, "inventarios") || !Array.isArray(inventarios) || !inventarios.every(inventarioValido)) {
    throw new Error("Histórico local inválido: coleção de inventários inválida.");
  }
  return { versao, registros, inventarios };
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
  readonly #publicarInventarioInicial?: (json: string) => void;

  constructor(diretorio: string, publicarInventarioInicial?: (json: string) => void) {
    this.#diretorio = validarDiretorio(diretorio);
    this.#arquivo = join(this.#diretorio, nomeArquivo);
    this.#publicarInventarioInicial = publicarInventarioInicial;
    this.#ler();
  }

  get registros(): readonly RegistroPersistido[] {
    return this.#ler().registros;
  }

  get inventarios(): readonly RegistroInventario[] {
    const documento = this.#ler();
    return documento.versao === 2 ? documento.inventarios : [];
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
    this.#atualizar((documento) => {
      documento.registros.push(registro);
      return documento;
    });
  }

  registrarInventario(resultado: ResultadoInventario): void {
    if (!ficaDentro(pastaDeDadosDoInventario, this.#diretorio)) {
      throw new Error("O histórico do inventário deve ficar na pasta de testes da F03, fora da entrada.");
    }
    const inventario = { acao: "inventariar", resultado };
    if (!inventarioValido(inventario)) {
      throw new TypeError("Resultado de inventário inválido para o histórico local.");
    }
    if (this.#publicarInventarioInicial) {
      validarDiretorio(this.#diretorio);
      const documento: DocumentoHistorico = { versao: 2, registros: [], inventarios: [inventario] };
      this.#publicarInventarioInicial(`${JSON.stringify(documento, null, 2)}\n`);
      return;
    }
    this.#atualizar((documento) => {
      const inventarios = documento.versao === 2 ? documento.inventarios : [];
      inventarios.push(inventario);
      return { versao: 2, registros: documento.registros, inventarios };
    });
  }

  #atualizar(transformar: (documento: DocumentoHistorico) => DocumentoHistorico): void {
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
      this.#substituir(transformar(this.#ler()));
    } finally {
      try {
        rmdirSync(marca);
      } catch {
        // A limpeza não muda se o JSON foi gravado ou preservado.
      }
    }
  }

  #ler(): DocumentoHistorico {
    validarDiretorio(this.#diretorio);
    const metadados = lstatSync(this.#arquivo, { throwIfNoEntry: false });
    if (!metadados) {
      return { versao: 1, registros: [] };
    }
    if (!metadados.isFile() || metadados.nlink !== 1) {
      throw new Error("Histórico local inválido: esperado um arquivo JSON sem redirecionamento.");
    }
    return lerDocumento(readFileSync(this.#arquivo, "utf8"));
  }

  #substituir(documento: DocumentoHistorico): void {
    const temporario = join(this.#diretorio, `.${nomeArquivo}.${randomUUID()}.tmp`);
    let criado = false;
    try {
      const descritor = openSync(temporario, "wx");
      criado = true;
      try {
        writeFileSync(descritor, `${JSON.stringify(documento, null, 2)}\n`, "utf8");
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
