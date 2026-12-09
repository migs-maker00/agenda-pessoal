"""Leitura local de PDFs. A autorização é explícita para cada sessão e operação."""
import ctypes as ct
from ctypes import wintypes as w
from contextlib import ExitStack, contextmanager
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
import unicodedata

RAIZ = Path(r"D:\Arquivos de Programas\ChatGPT\Nexus")
MAX_BYTES = 16 * 1024 * 1024
MAX_PAGINAS = 34
TIPOS = [
    ("identidade visual", "paleta cromática", "Guia de identidade visual"),
    ("nota fiscal", "valor total", "Nota fiscal"),
    ("manual de instalação", "requisitos de instalação", "Manual de instalação"),
]


class Recusa(Exception):
    pass


class Info(ct.Structure):
    _fields_ = [("attr", w.DWORD), ("tempos", w.DWORD * 6), ("volume", w.DWORD),
                ("alto", w.DWORD), ("baixo", w.DWORD), ("links", w.DWORD),
                ("id_alto", w.DWORD), ("id_baixo", w.DWORD)]

    def identidade(self):
        return f"{self.volume}:{self.id_alto << 32 | self.id_baixo}"


win = ct.WinDLL("kernel32", use_last_error=True)


def api(nome, resultado, *argumentos):
    chamada = getattr(win, nome)
    chamada.argtypes = argumentos
    chamada.restype = resultado
    return chamada


abrir = api("CreateFileW", w.HANDLE, w.LPCWSTR, w.DWORD, w.DWORD, w.LPVOID,
            w.DWORD, w.DWORD, w.HANDLE)
fechar = api("CloseHandle", w.BOOL, w.HANDLE)
inspecionar = api("GetFileInformationByHandle", w.BOOL, w.HANDLE, ct.POINTER(Info))
resolver = api("GetFinalPathNameByHandleW", w.DWORD, w.HANDLE, w.LPWSTR, w.DWORD, w.DWORD)
ler = api("ReadFile", w.BOOL, w.HANDLE, w.LPVOID, w.DWORD, ct.POINTER(w.DWORD), w.LPVOID)


def limitar_memoria():
    # JOBOBJECT_EXTENDED_LIMIT_INFORMATION (Windows SDK), limite privado por processo.
    size = ct.c_size_t
    class Basico(ct.Structure):
        _fields_ = [("tempos", ct.c_longlong * 2), ("flags", w.DWORD),
                    ("minimo", size), ("maximo", size), ("processos", w.DWORD),
                    ("afinidade", size), ("prioridade", w.DWORD), ("classe", w.DWORD)]
    class Limites(ct.Structure):
        _fields_ = [("basico", Basico), ("io", ct.c_ulonglong * 6),
                    ("memoria", size), ("job", size), ("picos", size * 2)]
    criar = api("CreateJobObjectW", w.HANDLE, w.LPVOID, w.LPCWSTR)
    configurar = api("SetInformationJobObject", w.BOOL, w.HANDLE, ct.c_int, w.LPVOID, w.DWORD)
    associar = api("AssignProcessToJobObject", w.BOOL, w.HANDLE, w.HANDLE)
    processo = api("GetCurrentProcess", w.HANDLE)
    limites = Limites()
    limites.basico.flags = 0x100
    limites.memoria = 256 * 1024 * 1024
    job = criar(None, None)
    if not job or not configurar(job, 9, ct.byref(limites), ct.sizeof(limites)) or not associar(job, processo()):
        raise Recusa("indisponivel")
    # O kernel mantém o handle até o fim deste processo de uma única consulta.


@contextmanager
def objeto(caminho, pasta):
    # OPEN_REPARSE_POINT, BACKUP_SEMANTICS, share apenas para leitura.
    h = abrir(str(caminho), 128 if pasta else 0x80000000, 1, None, 3, 0x02200000, None)
    if h == ct.c_void_p(-1).value:
        erro = ct.get_last_error()
        if erro in (2, 3) and not pasta:
            raise Recusa("nao_encontrado")
        raise Recusa("nao_autorizado" if erro == 5 else "indisponivel")
    try:
        info = Info()
        final = ct.create_unicode_buffer(32768)
        tamanho = resolver(h, final, len(final), 0)
        if not inspecionar(h, ct.byref(info)) or not 0 < tamanho < len(final):
            raise Recusa("indisponivel")
        if final.value != "\\\\?\\" + str(caminho) or info.attr & 0x400 or bool(info.attr & 16) != pasta:
            raise Recusa("nao_autorizado")
        if not (info.id_alto or info.id_baixo):
            raise Recusa("nao_autorizado")
        yield h, info
    finally:
        fechar(h)


def normalizar(texto):
    return " ".join(unicodedata.normalize("NFKD", texto.casefold()).encode("ascii", "ignore").decode().split())


def candidatos(pedido, grant):
    if not isinstance(grant, dict) or set(grant) != {"operacao","ativo","raizId","arquivos"} or \
            grant["operacao"] != "reconhecer-pdf-nexus" or grant["ativo"] is not True:
        raise Recusa("nao_autorizado")
    itens = grant["arquivos"]
    if not isinstance(itens, list) or len(itens) > 32 or not re.fullmatch(r"\d+:\d+", grant["raizId"]):
        raise Recusa("nao_autorizado")
    encontrados = []
    vistos = set()
    for item in itens:
        if not isinstance(item, dict) or set(item) != {"nome","id","sha256"}:
            raise Recusa("nao_autorizado")
        nome = item["nome"]
        if not isinstance(nome,str) or not re.fullmatch(r"[\w][\w .()-]{0,150}\.pdf", nome, re.I) or \
                Path(nome).is_reserved() or nome.casefold() in vistos or \
                not re.fullmatch(r"\d+:\d+", item["id"]) or not re.fullmatch(r"[0-9a-f]{64}", item["sha256"]):
            raise Recusa("nao_autorizado")
        vistos.add(nome.casefold())
        if (pedido.casefold() == nome.casefold() if pedido.lower().endswith(".pdf")
                else pedido.casefold() in nome.casefold()):
            encontrados.append(item)
    return encontrados


def identificar(dados, nome):
    from pypdf import PdfReader
    try:
        pdf = PdfReader(io.BytesIO(dados), strict=True)
        if pdf.is_encrypted:
            raise Recusa("nao_reconhecivel")
        paginas = len(pdf.pages)
        if paginas > MAX_PAGINAS:
            return dict(estado="limite_paginas_excedido", paginas=paginas, limite=MAX_PAGINAS)
        if paginas == 0:
            raise Recusa("nao_reconhecivel")
        provas = {}
        paginas_dos_sinais = {}
        for numero, pagina in enumerate(pdf.pages, 1):
            texto = normalizar(pagina.extract_text() or "")
            for sinal in re.finditer(r"\b(?:identidade visual|tipografias?|logotipos?)\b", texto):
                paginas_dos_sinais.setdefault(sinal[0].removesuffix("s"), numero)
            for tipo, evidencia, rotulo in TIPOS:
                if normalizar(tipo) in texto and normalizar(evidencia) in texto:
                    provas.setdefault(rotulo, (numero, tipo, evidencia))
        sinais = ("identidade visual", "tipografia", "logotipo")
        if all(s in paginas_dos_sinais for s in sinais):
            evidencia = ", ".join(f"{s} (p. {paginas_dos_sinais[s]})" for s in sinais)
            provas.setdefault("Guia de identidade visual", (paginas_dos_sinais["identidade visual"],
                                                           "identidade visual", evidencia))
        if len(provas) != 1:
            raise Recusa("nao_reconhecivel")
    except Recusa:
        raise
    except Exception:
        raise Recusa("nao_reconhecivel") from None
    rotulo, (pagina, tipo, evidencia) = next(iter(provas.items()))
    sugestao = normalizar(re.sub(r"[-_.]", " ", nome))
    return dict(estado="sucesso", nome=nome, identificacao=rotulo, pagina=pagina, evidencia=evidencia,
                divergencia=any(outro != tipo and normalizar(outro) in sugestao for outro, _, _ in TIPOS))


def executar():
    limitar_memoria()
    args = json.load(sys.stdin.buffer)
    pedido = args["pedido"]
    if not isinstance(pedido,str) or not re.fullmatch(r"[\w][\w .()-]{0,154}",pedido):
        raise Recusa("fora_do_escopo")
    try:
        encontrados = candidatos(pedido, args["autorizacao"])
    except (TypeError, KeyError, ValueError):
        raise Recusa("nao_autorizado") from None
    if not encontrados:
        raise Recusa("nao_encontrado")
    if len(encontrados) > 1:
        return dict(estado="esclarecer", candidatos=[i["nome"] for i in encontrados])
    item = encontrados[0]
    with ExitStack() as pilha:
        for d in [*reversed(RAIZ.parents), RAIZ]:
            _, info = pilha.enter_context(objeto(d, True))
        if info.identidade() != args["autorizacao"]["raizId"]:
            raise Recusa("nao_autorizado")
        h, info = pilha.enter_context(objeto(RAIZ / item["nome"], False))
        if info.identidade() != item["id"] or info.links != 1 or info.attr & 0x46:
            raise Recusa("nao_autorizado")
        if info.alto or info.baixo > MAX_BYTES:
            raise Recusa("limite_excedido")
        buf = ct.create_string_buffer(info.baixo)
        n = w.DWORD()
        if not ler(h, buf, info.baixo, ct.byref(n), None) or n.value != info.baixo:
            raise Recusa("indisponivel")
        dados = buf.raw
        if hashlib.sha256(dados).hexdigest() != item["sha256"]:
            raise Recusa("nao_autorizado")
        return identificar(dados, item["nome"])


if __name__ == "__main__":
    try:
        resultado = executar()
    except Recusa as erro:
        resultado = {"estado":str(erro)}
    except Exception:
        resultado = {"estado":"indisponivel"}
    print(json.dumps(resultado, ensure_ascii=True))
