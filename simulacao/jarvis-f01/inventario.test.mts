import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  linkSync,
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
import { dirname, join, relative } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

import { HistoricoLocal } from './historico-local.mts';
import { inventariar } from './inventario.mts';
import { MotorDeTarefas } from './motor.mts';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '.dados-teste-f03');
const entrada = join(raiz, 'entrada');
const pastaHistorico = join(raiz, 'historico');
const arquivoHistorico = join(pastaHistorico, 'historico.json');
let raizCriada = false;

before(() => {
  mkdirSync(raiz);
  raizCriada = true;
  assert.equal(relative(raiz, realpathSync(raiz)), '');
});

after(() => {
  if (raizCriada) rmdirSync(raiz);
});

function preparar(t: TestContext, jsonInicial?: string) {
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

  pasta(pastaHistorico);
  if (jsonInicial !== undefined) writeFileSync(arquivoHistorico, jsonInicial, { flag: 'wx' });
  limpeza.push(() => {
    if (existsSync(arquivoHistorico)) unlinkSync(arquivoHistorico);
  });
  return {
    pasta,
    arquivo,
    historico: new HistoricoLocal(pastaHistorico),
    removerDepois(remover: () => void) {
      limpeza.push(remover);
    },
  };
}

function tentarCriarVinculo(t: TestContext, tipo: string, criar: () => void): boolean {
  try {
    criar();
    return true;
  } catch (erro) {
    const codigo = (erro as NodeJS.ErrnoException).code;
    if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP'].includes(codigo ?? '')) {
      throw erro;
    }
    t.diagnostic(tipo + ' indisponível no ambiente (' + codigo + ')');
    return false;
  }
}

function removerJuncao(caminho: string) {
  if (process.platform === 'win32') {
    rmdirSync(caminho);
  } else {
    unlinkSync(caminho);
  }
}

test('restringe o inventário ao caminho absoluto autorizado e ao primeiro nível', { timeout: 10_000 }, (t) => {
  const { pasta, arquivo, historico } = preparar(t);
  const pastaIrma = join(raiz, 'entrada-extra');
  const pastaInterna = join(entrada, 'interna');
  pasta(entrada);
  pasta(pastaInterna);
  pasta(pastaIrma);
  arquivo(join(entrada, 'Jarvis.txt'), 'arquivo fictício de entrada');
  arquivo(join(pastaInterna, 'Nexus.txt'), 'arquivo fictício no subdiretório');
  arquivo(join(pastaIrma, 'CriptoLab.txt'), 'arquivo fictício na pasta irmã');

  for (const caminho of [pastaIrma, pastaInterna, '.dados-teste-f03/entrada']) {
    assert.equal(inventariar(caminho, historico).resultado, 'bloqueio');
  }

  const inventario = inventariar(entrada, historico);
  assert.equal(inventario.resultado, 'sucesso');
  if (inventario.resultado === 'sucesso') {
    assert.deepEqual(inventario.arquivos.map(({ nome }) => nome), ['Jarvis.txt']);
  }
});

test('classifica por palavra inteira e preserva os arquivos em duas leituras', { timeout: 10_000 }, (t) => {
  const { pasta, arquivo, historico } = preparar(t);
  pasta(entrada);
  const esperados = [
    { nome: 'CriptoLab - notas.TSV', extensao: '.tsv', destino: 'CriptoLab' },
    { nome: 'Jarvis - North.TXT', extensao: '.txt', destino: 'Jarvis' },
    { nome: 'Nexus e CriptoLab.txt', extensao: '.txt', destino: 'Revisar' },
    { nome: 'agenda.jarvis', extensao: '.jarvis', destino: 'Revisar' },
    { nome: 'arquivo', extensao: '', destino: 'Revisar' },
    { nome: 'jarvisnexus.txt', extensao: '.txt', destino: 'Revisar' },
    { nome: 'north - rascunho.MD', extensao: '.md', destino: 'Jarvis' },
    { nome: 'northwest.txt', extensao: '.txt', destino: 'Revisar' },
    { nome: 'rotina-NeXuS', extensao: '', destino: 'Nexus' },
  ];
  for (const { nome } of [...esperados].reverse()) {
    arquivo(join(entrada, nome), 'conteúdo fictício de ' + nome);
  }
  const antes = esperados.map(({ nome }) => {
    const caminho = join(entrada, nome);
    return { conteudo: readFileSync(caminho), modificado: statSync(caminho).mtimeMs };
  });

  const primeira = inventariar(entrada, historico);
  assert.equal(primeira.resultado, 'sucesso');
  if (primeira.resultado === 'sucesso') {
    assert.deepEqual(primeira.arquivos.map(({ nome, extensao, destino }) => ({
      nome, extensao, destino,
    })), esperados);
    assert.ok(primeira.arquivos.every(({ motivo }) => motivo.trim().length > 0));
  }
  assert.deepEqual(inventariar(entrada, historico), primeira);
  assert.deepEqual(readdirSync(entrada).sort(), esperados.map(({ nome }) => nome));
  assert.deepEqual(esperados.map(({ nome }) => {
    const caminho = join(entrada, nome);
    return { conteudo: readFileSync(caminho), modificado: statSync(caminho).mtimeMs };
  }), antes);
});

test('ignora atalhos, junções e links na pasta de entrada', { timeout: 10_000 }, (t) => {
  const { pasta, arquivo, historico, removerDepois } = preparar(t);
  const alvos = join(raiz, 'alvos');
  const alvoFisico = join(alvos, 'Nexus.txt');
  const juncao = join(entrada, 'Jarvis - juncao');
  const linkFisico = join(entrada, 'Nexus - vinculo.txt');
  const linkSimbolico = join(entrada, 'Nexus - link.txt');
  pasta(entrada);
  pasta(alvos);
  arquivo(alvoFisico, 'conteúdo fictício do alvo');
  arquivo(join(entrada, 'CriptoLab.txt'), 'conteúdo fictício comum');
  arquivo(join(entrada, 'Jarvis.LNK'), 'atalho fictício');
  arquivo(join(entrada, 'Nexus.url'), 'atalho web fictício');

  if (tentarCriarVinculo(t, 'junção interna', () => symlinkSync(alvos, juncao, 'junction'))) {
    removerDepois(() => removerJuncao(juncao));
    assert.ok(lstatSync(juncao).isSymbolicLink());
  }
  if (tentarCriarVinculo(t, 'link físico', () => linkSync(alvoFisico, linkFisico))) {
    removerDepois(() => unlinkSync(linkFisico));
    assert.ok(statSync(linkFisico).nlink > 1);
  }
  if (tentarCriarVinculo(t, 'link simbólico de arquivo', () => symlinkSync(alvoFisico, linkSimbolico, 'file'))) {
    removerDepois(() => unlinkSync(linkSimbolico));
    assert.ok(lstatSync(linkSimbolico).isSymbolicLink());
  }

  const inventario = inventariar(entrada, historico);
  assert.equal(inventario.resultado, 'sucesso');
  if (inventario.resultado === 'sucesso') {
    assert.deepEqual(inventario.arquivos.map(({ nome }) => nome), ['CriptoLab.txt']);
  }
  assert.equal(readFileSync(alvoFisico, 'utf8'), 'conteúdo fictício do alvo');
});

test('bloqueia a pasta de entrada quando o caminho é uma junção', { timeout: 10_000 }, (t) => {
  const { pasta, arquivo, historico, removerDepois } = preparar(t);
  const alvo = join(raiz, 'alvo-entrada');
  pasta(alvo);
  arquivo(join(alvo, 'Nexus.txt'), 'arquivo fictício no alvo');
  if (!tentarCriarVinculo(t, 'junção de entrada', () => symlinkSync(alvo, entrada, 'junction'))) {
    t.skip('O ambiente não permitiu criar a junção de entrada.');
    return;
  }
  removerDepois(() => removerJuncao(entrada));
  assert.ok(lstatSync(entrada).isSymbolicLink());

  assert.equal(inventariar(entrada, historico).resultado, 'bloqueio');
  assert.deepEqual(historico.inventarios, [{ acao: 'inventariar', resultado: 'bloqueio' }]);
});

test('registra a falha real de leitura quando a pasta autorizada está ausente', { timeout: 10_000 }, (t) => {
  const { historico } = preparar(t);
  assert.ok(!existsSync(entrada));

  const inventario = inventariar(entrada, historico);
  assert.equal(inventario.resultado, 'falha');
  assert.deepEqual(new HistoricoLocal(pastaHistorico).inventarios, [
    { acao: 'inventariar', resultado: 'falha' },
  ]);
});

test('recusa armazenar o histórico dentro da entrada', { timeout: 10_000 }, (t) => {
  const { pasta, arquivo } = preparar(t);
  const subpasta = join(entrada, 'subpasta');
  const nome = 'Nexus.txt';
  const caminhoDoJson = join(entrada, 'historico.json');
  const conteudo = 'arquivo de entrada fictício com nome de histórico';
  pasta(entrada);
  pasta(subpasta);
  arquivo(join(entrada, nome), 'arquivo fictício');
  arquivo(caminhoDoJson, conteudo);

  for (const pastaDeGravacao of [entrada, subpasta]) {
    assert.throws(() => new HistoricoLocal(pastaDeGravacao), /histórico.*fora da entrada/i);
  }
  assert.deepEqual(readdirSync(entrada).sort(), [nome, 'historico.json', 'subpasta']);
  assert.equal(readFileSync(caminhoDoJson, 'utf8'), conteudo);
  assert.deepEqual(readdirSync(subpasta), []);
});

test('preserva registros F02 e persiste apenas ação e resultado dos inventários', { timeout: 10_000 }, (t) => {
  const registroAntigo = {
    idTarefa: randomUUID(),
    horario: '2026-01-01T00:00:00.000Z',
    acao: 'ler',
    decisao: 'permitida',
    resultado: 'sucesso',
  };
  const { pasta, arquivo, historico } = preparar(t, JSON.stringify({
    versao: 1,
    registros: [registroAntigo],
  }));
  pasta(entrada);
  arquivo(join(entrada, 'Jarvis - inventário fictício.txt'), 'conteúdo fictício privado');
  assert.deepEqual(historico.registros, [registroAntigo]);
  assert.deepEqual(historico.inventarios, []);

  assert.equal(inventariar(entrada, historico).resultado, 'sucesso');
  assert.equal(inventariar(pastaHistorico, historico).resultado, 'bloqueio');

  const inventarios = [
    { acao: 'inventariar', resultado: 'sucesso' },
    { acao: 'inventariar', resultado: 'bloqueio' },
  ];
  const reaberto = new HistoricoLocal(pastaHistorico);
  assert.deepEqual(reaberto.registros, [registroAntigo]);
  assert.deepEqual(reaberto.inventarios, inventarios);
  assert.deepEqual(JSON.parse(readFileSync(arquivoHistorico, 'utf8')), {
    versao: 2,
    registros: [registroAntigo],
    inventarios,
  });

  const caminhoVirtual = '/ficticio/leitura.txt';
  const motor = new MotorDeTarefas(['/ficticio'], { [caminhoVirtual]: 'simulação' }, reaberto);
  assert.equal(motor.executar({ acao: 'ler', caminho: caminhoVirtual }).resultado, 'sucesso');
  const aposLeitura = new HistoricoLocal(pastaHistorico);
  assert.equal(aposLeitura.registros.length, 2);
  assert.deepEqual(aposLeitura.registros[0], registroAntigo);
  assert.deepEqual(aposLeitura.inventarios, inventarios);
});
