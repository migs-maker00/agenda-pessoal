import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

const pastaDaSimulacao = dirname(fileURLToPath(import.meta.url));
const cli = join(pastaDaSimulacao, 'inventario-cli.mts');
const raiz = join(pastaDaSimulacao, '.dados-teste-f03');
const entrada = join(raiz, 'entrada');
const alvos = join(raiz, 'alvos-f04');
const pastaHistorico = join(raiz, 'historico-f04');
const arquivoHistorico = join(pastaHistorico, 'historico.json');
let raizCriada = false;

before(() => {
  assert.equal(relative(pastaDaSimulacao, realpathSync(pastaDaSimulacao)), '');
  mkdirSync(raiz);
  raizCriada = true;
});

after(() => {
  if (raizCriada) rmdirSync(raiz);
});

function preparar(t: TestContext) {
  const limpeza: (() => void)[] = [];
  t.after(() => {
    for (const remover of limpeza.reverse()) remover();
  });

  function pasta(caminho: string) {
    mkdirSync(caminho);
    limpeza.push(() => rmdirSync(caminho));
  }

  function arquivo(caminho: string, conteudo: string) {
    writeFileSync(caminho, conteudo, { flag: 'wx' });
    limpeza.push(() => unlinkSync(caminho));
  }

  function historico(jsonInicial?: string) {
    pasta(pastaHistorico);
    if (jsonInicial !== undefined) writeFileSync(arquivoHistorico, jsonInicial, { flag: 'wx' });
    limpeza.push(() => {
      if (existsSync(arquivoHistorico)) unlinkSync(arquivoHistorico);
    });
  }

  function juncao(caminho: string, alvo: string) {
    symlinkSync(alvo, caminho, 'junction');
    limpeza.push(() => {
      if (process.platform === 'win32') {
        rmdirSync(caminho);
      } else {
        unlinkSync(caminho);
      }
    });
    assert.ok(lstatSync(caminho).isSymbolicLink());
  }

  return {
    pasta,
    arquivo,
    historico,
    juncao,
    removerDepois(remover: () => void) {
      limpeza.push(remover);
    },
  };
}

function executarCli(...argumentos: string[]) {
  const processo = spawnSync(process.execPath, [cli, ...argumentos], {
    cwd: raiz,
    encoding: 'utf8',
    timeout: 15_000,
    windowsHide: true,
  });
  assert.ifError(processo.error);
  assert.equal(processo.signal, null);
  return processo;
}

function verificarHistorico(resultado: 'sucesso' | 'bloqueio' | 'falha') {
  assert.deepEqual(JSON.parse(readFileSync(arquivoHistorico, 'utf8')), {
    versao: 2,
    registros: [],
    inventarios: [{ acao: 'inventariar', resultado }],
  });
}

test('mostra o inventário em ordem, encaminha ambiguidades e mantém os arquivos intactos', (t) => {
  const { pasta, arquivo, historico } = preparar(t);
  const interna = join(entrada, 'interna');
  pasta(entrada);
  pasta(interna);
  pasta(alvos);
  historico();
  assert.ok(!existsSync(arquivoHistorico));
  const caminhos = [
    join(entrada, 'arquivo sem projeto.txt'),
    join(entrada, 'North - roteiro.MD'),
    join(entrada, 'Jarvis e Nexus.txt'),
    join(entrada, 'CriptoLab - notas.csv'),
    join(interna, 'Nexus - interno.txt'),
    join(alvos, 'Jarvis - fora.txt'),
  ];
  for (const caminho of caminhos) arquivo(caminho, 'conteúdo fictício de ' + basename(caminho));
  const antes = caminhos.map((caminho) => ({
    conteudo: readFileSync(caminho),
    modificacao: statSync(caminho).mtimeMs,
  }));
  const listaAnterior = readdirSync(entrada).sort();

  const processo = executarCli();
  assert.equal(processo.status, 0, processo.stderr);
  assert.equal(processo.stderr, '');
  assert.deepEqual(processo.stdout.trimEnd().split(/\r?\n/), [
    'CriptoLab - notas.csv → CriptoLab → O nome identifica somente o projeto CriptoLab.',
    'Jarvis e Nexus.txt → Revisar → O nome indica mais de um projeto: Jarvis, Nexus.',
    'North - roteiro.MD → Jarvis → O nome identifica somente o projeto Jarvis.',
    'arquivo sem projeto.txt → Revisar → O nome não contém um identificador de projeto.',
  ]);
  t.diagnostic(processo.stdout);
  verificarHistorico('sucesso');
  assert.deepEqual(readdirSync(entrada).sort(), listaAnterior);
  assert.deepEqual(readdirSync(interna), ['Nexus - interno.txt']);
  assert.deepEqual(readdirSync(alvos), ['Jarvis - fora.txt']);
  assert.deepEqual(caminhos.map((caminho) => ({
    conteudo: readFileSync(caminho),
    modificacao: statSync(caminho).mtimeMs,
  })), antes);
});

test('informa que não há arquivos elegíveis quando a entrada está vazia', (t) => {
  const { pasta, historico } = preparar(t);
  pasta(entrada);
  historico();

  const processo = executarCli();
  assert.equal(processo.status, 0, processo.stderr);
  assert.equal(processo.stdout.trimEnd(), 'Nenhum arquivo elegível.');
  assert.equal(processo.stderr, '');
  verificarHistorico('sucesso');
});

test('rejeita argumentos antes de abrir a entrada ou o histórico', (t) => {
  const { pasta, arquivo, historico } = preparar(t);
  const jsonInvalido = '{"versao":';
  pasta(alvos);
  const alvo = join(alvos, 'Jarvis - argumento.txt');
  arquivo(alvo, 'conteúdo fictício passado como argumento');
  historico(jsonInvalido);
  const anterior = readFileSync(arquivoHistorico);

  const processo = executarCli(alvo);
  assert.equal(processo.status, 2, processo.stderr);
  assert.equal(processo.stdout, '');
  assert.equal(processo.stderr.trimEnd(), 'Este comando não aceita argumentos.');
  assert.ok(!existsSync(entrada));
  assert.deepEqual(readFileSync(arquivoHistorico), anterior);
  assert.equal(readFileSync(alvo, 'utf8'), 'conteúdo fictício passado como argumento');
});

test('preserva os bytes do histórico inválido e não imprime o inventário', (t) => {
  const { pasta, arquivo, historico } = preparar(t);
  pasta(entrada);
  arquivo(join(entrada, 'Nexus.txt'), 'conteúdo fictício');
  historico('{"versao": 2,\r\n  "registros": ');
  const anterior = readFileSync(arquivoHistorico);

  const processo = executarCli();
  assert.equal(processo.status, 1, processo.stderr);
  assert.equal(processo.stdout, '');
  assert.match(processo.stderr, /Histórico local inválido ou inacessível/);
  assert.deepEqual(readFileSync(arquivoHistorico), anterior);
  assert.deepEqual(readdirSync(pastaHistorico), ['historico.json']);
});

test('não cria o diretório do histórico quando está ausente', (t) => {
  const { pasta } = preparar(t);
  pasta(entrada);
  assert.ok(!existsSync(pastaHistorico));

  const processo = executarCli();
  assert.equal(processo.status, 1, processo.stderr);
  assert.equal(processo.stdout, '');
  assert.equal(processo.stderr.trimEnd(), 'Diretório do histórico local ausente.');
  assert.ok(!existsSync(pastaHistorico));
  assert.deepEqual(readdirSync(entrada), []);
});

test('registra a falha de consulta e deixa stdout vazio quando a entrada está ausente', (t) => {
  const { historico } = preparar(t);
  historico();
  assert.ok(!existsSync(entrada));

  const processo = executarCli();
  assert.equal(processo.status, 1, processo.stderr);
  assert.equal(processo.stdout, '');
  assert.match(processo.stderr, /Não foi possível consultar os metadados da entrada autorizada/);
  verificarHistorico('falha');
  assert.ok(!existsSync(entrada));
});

test('preserva o último histórico quando outra gravação impede o registro', (t) => {
  const { pasta, arquivo, historico } = preparar(t);
  pasta(entrada);
  arquivo(join(entrada, 'North.txt'), 'conteúdo fictício');
  historico(JSON.stringify({
    versao: 2,
    registros: [],
    inventarios: [{ acao: 'inventariar', resultado: 'sucesso' }],
  }, null, 2) + '\n');
  const marca = '.historico-gravacao-' + process.pid + '-' + randomUUID();
  pasta(join(pastaHistorico, marca));
  const anterior = readFileSync(arquivoHistorico);

  const processo = executarCli();
  assert.equal(processo.status, 1, processo.stderr);
  assert.equal(processo.stdout, '');
  assert.match(processo.stderr, /Não foi possível registrar o inventário/);
  assert.deepEqual(readFileSync(arquivoHistorico), anterior);
  assert.deepEqual(readdirSync(pastaHistorico).sort(), [marca, 'historico.json']);
});

test('bloqueia a entrada quando é uma junção', (t) => {
  const { pasta, arquivo, historico, juncao } = preparar(t);
  pasta(alvos);
  const alvo = join(alvos, 'Nexus - alvo da junção.txt');
  arquivo(alvo, 'conteúdo fictício do alvo');
  historico();
  juncao(entrada, alvos);

  const processo = executarCli();
  assert.equal(processo.status, 2, processo.stderr);
  assert.equal(processo.stdout, '');
  assert.ok(processo.stderr.trim().length > 0);
  assert.equal(readFileSync(alvo, 'utf8'), 'conteúdo fictício do alvo');
  assert.deepEqual(readdirSync(alvos), [basename(alvo)]);
  verificarHistorico('bloqueio');
});

test('recusa a junção no diretório do histórico e preserva o alvo', (t) => {
  const { pasta, arquivo, juncao } = preparar(t);
  const destino = join(alvos, 'historico');
  const jsonNoAlvo = join(destino, 'historico.json');
  pasta(entrada);
  pasta(alvos);
  pasta(destino);
  arquivo(jsonNoAlvo, '{"versao":1,"registros":[]}\n');
  juncao(pastaHistorico, destino);
  const anterior = readFileSync(jsonNoAlvo);

  const processo = executarCli();
  assert.equal(processo.status, 1, processo.stderr);
  assert.equal(processo.stdout, '');
  assert.match(processo.stderr, /sem links ou junções/i);
  assert.deepEqual(readFileSync(jsonNoAlvo), anterior);
  assert.deepEqual(readdirSync(destino), ['historico.json']);
});

test('exclui um link simbólico de arquivo da listagem', (t) => {
  const { pasta, arquivo, historico, removerDepois } = preparar(t);
  pasta(entrada);
  pasta(alvos);
  const alvo = join(alvos, 'Nexus - alvo do link.txt');
  const link = join(entrada, 'Nexus - link.txt');
  arquivo(alvo, 'conteúdo fictício do alvo');
  arquivo(join(entrada, 'Jarvis.txt'), 'conteúdo fictício da entrada');
  historico();
  try {
    symlinkSync(alvo, link, 'file');
  } catch (erro) {
    const { code, errno } = erro as NodeJS.ErrnoException;
    if (process.platform === 'win32' && code === 'EPERM' && errno === -4048) {
      const motivo = 'O Windows recusou criar o link simbólico de arquivo com EPERM (-4048).';
      t.diagnostic(motivo);
      t.skip(motivo);
      return;
    }
    throw erro;
  }
  removerDepois(() => unlinkSync(link));
  assert.ok(lstatSync(link).isSymbolicLink());

  const processo = executarCli();
  assert.equal(processo.status, 0, processo.stderr);
  assert.equal(processo.stderr, '');
  assert.equal(processo.stdout.trimEnd(), 'Jarvis.txt → Jarvis → O nome identifica somente o projeto Jarvis.');
  assert.equal(readFileSync(alvo, 'utf8'), 'conteúdo fictício do alvo');
  verificarHistorico('sucesso');
});
