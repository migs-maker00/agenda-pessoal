import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { gravarResumoConfirmado, type Resumo } from "../f10/memoria.mts";
import { identificar, normalizar, type Projeto } from "../../simulacao/jarvis-f01/projetos-autorizados.mts";

const campos = ["ultimoAvanco", "decisao", "proximoPasso"] as const;
const rotulos: Record<string, keyof Resumo> = {
  "ultimo avanco":"ultimoAvanco", "avanco":"ultimoAvanco", "decisao":"decisao", "proximo passo":"proximoPasso",
};
const pedido = /^jarvis,\s*prepara o resumo (?:do|da) ([a-z0-9]+)[.!?]?$/u;

function extrairNota(linha: string): [keyof Resumo, string] | undefined {
  const separador = linha.indexOf(":");
  if (separador >= 0) {
    const rotulo = normalizar(linha.slice(0,separador));
    if (Object.hasOwn(rotulos,rotulo)) return [rotulos[rotulo], linha.slice(separador+1).trim()];
  }
  const texto = normalizar(linha);
  if (/^(concluimos|terminamos|finalizamos) /u.test(texto)) return ["ultimoAvanco",linha];
  if (/^decidimos /u.test(texto)) return ["decisao",linha];
  if (/^(vamos |o proximo passo e )/u.test(texto)) return ["proximoPasso",linha];
}

function mostrar(evento: object) { console.log(JSON.stringify(evento)); }

export async function prepararResumo(texto: string) {
  const inicial = pedido.exec(normalizar(texto));
  if (!inicial) return {estado:"fora_do_escopo"};
  let projeto = identificar(inicial[1]);
  if (!projeto) return {estado:"projeto_desconhecido"};

  let notas: Partial<Resumo> = {};
  let revisao: { projeto:Projeto; resumo:Resumo; confirmar:string } | undefined;
  const linhas = createInterface({input:process.stdin, crlfDelay:Infinity, terminal:false});
  try {
    mostrar({estado:"aguardando_notas", projeto, instrucao:
      "Envie uma nota por linha. Use Avanço:, Decisão: e Próximo passo:. Repetir um campo substitui seu texto. Digite revisar ou cancelar."});
    for await (const entrada of linhas) {
      const linha = entrada.trim();
      if (!linha) continue;
      const comando = normalizar(linha);
      if (comando === "cancelar") return {estado:"cancelado",projeto};
      if (/^ok(?: |$)/u.test(comando)) {
        if (revisao && linha === revisao.confirmar) return gravarResumoConfirmado(revisao.projeto,revisao.resumo);
        mostrar({estado:"confirmacao_invalida",projeto});
        continue;
      }
      if (comando === "revisar") {
        revisao = undefined;
        const {ultimoAvanco,decisao,proximoPasso} = notas;
        if (!ultimoAvanco || !decisao || !proximoPasso) {
          mostrar({estado:"rascunho_incompleto",projeto,resumo:{...notas},faltam:campos.filter(c => !notas[c])});
          continue;
        }
        const resumo = {ultimoAvanco,decisao,proximoPasso};
        const confirmar = "OK "+projeto+" "+randomBytes(8).toString("hex");
        revisao = {projeto,resumo,confirmar};
        mostrar({estado:"aguardando_confirmacao",...revisao});
        continue;
      }
      revisao = undefined;
      if (comando.startsWith("jarvis,")) {
        const novo = pedido.exec(comando);
        if (!novo) return {estado:"fora_do_escopo"};
        projeto = identificar(novo[1]);
        if (!projeto) return {estado:"projeto_desconhecido"};
        notas = {};
        mostrar({estado:"aguardando_notas",projeto});
        continue;
      }
      const nota = extrairNota(linha);
      if (!nota || nota[1].length > 2000) {
        mostrar({estado:"nota_nao_incluida",projeto,instrucao:"Reenvie a nota com o campo e até 2000 caracteres."});
        continue;
      }
      const [campo,valor] = nota;
      if (valor) notas[campo] = valor;
      else delete notas[campo];
    }
    return {estado:"sem_confirmacao",projeto};
  } finally { linhas.close(); }
}
