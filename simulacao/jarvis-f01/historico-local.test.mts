import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

import { HistoricoLocal } from './historico-local.mts';
import { MotorDeTarefas } from './motor.mts';

const pastaDeDados = join(dirname(fileURLToPath(import.meta.url)), '.dados-teste-f02');
const moduloHistorico = new URL('./historico-local.mts', import.meta.url).href;
const moduloMotor = new URL('./motor.mts', import.meta.url).href;
const arquivoDeHistorico = 'historico.json';
const origem = '/dados/origem.txt';
const destino = '/dados/destino.txt';
const tarefaDeLeitura = { acao: 'ler', caminho: origem };
let raizCriadaPelaSuite = false;

before(() => {
  assert.equal(relative(dirname(pastaDeDados), realpathSync(dirname(pastaDeDados))), '');
  raizCriadaPelaSuite = mkdirSync(pastaDeDados, { recursive: true }) !== undefined;
  assert.equal(relative(pastaDeDados, realpathSync(pastaDeDados)), '');
});

after(() => {
  if (raizCriadaPelaSuite) rmdirSync(pastaDeDados);
});

function criarPastaDeTeste(t: TestContext): string {
  const pasta = mkdtempSync(join(pastaDeDados, 'caso-'));
  t.after(() => {
    assert.equal(relative(pasta, realpathSync(pasta)), '');
    for (const nome of readdirSync(pasta)) {
      const item = join(pasta, nome);
      if (lstatSync(item).isDirectory()) {
        rmdirSync(item);
      } else {
        unlinkSync(item);
      }
    }
    rmdirSync(pasta);
  });
  return pasta;
}

function executarEmProcesso(codigo: string, pasta: string, ...argumentos: string[]) {
  const processo = spawnSync(process.execPath, [
    '--experimental-strip-types',
    '--input-type=module',
    '--eval',
    codigo,
    pasta,
    moduloHistorico,
    moduloMotor,
    ...argumentos,
  ], { encoding: 'utf8', timeout: 15_000, windowsHide: true });
  assert.ifError(processo.error);
  return processo;
}

test('o JSON persiste somente os campos de auditoria para sucesso, bloqueio e falha', (t) => {
  const pasta = criarPastaDeTeste(t);
  const historico = new HistoricoLocal(pasta);
  const sufixo = randomUUID();
  const caminho = '/privado/origem-' + sufixo + '.txt';
  const novoCaminho = '/privado/destino-' + sufixo + '.txt';
  const conteudo = 'conteudo-ficticio-' + sufixo;
  const entradaInvalida = 'entrada-ficticia-' + sufixo;
  const motor = new MotorDeTarefas(['/privado'], { [caminho]: conteudo }, historico);
  const aprovacao = motor.aprovarMovimento(caminho, novoCaminho);

  motor.executar({ acao: 'ler', caminho });
  motor.executar({ acao: 'mover', origem: caminho, destino: novoCaminho });
  motor.executar({ acao: 'mover', origem: caminho, destino: novoCaminho, aprovacao });
  motor.executar({ acao: 'ler', caminho });
  motor.executar({ acao: entradaInvalida, caminho, conteudo });

  const json = readFileSync(join(pasta, arquivoDeHistorico), 'utf8');
  for (const dadoPrivado of [caminho, novoCaminho, conteudo, entradaInvalida]) {
    assert.ok(!json.includes(dadoPrivado));
  }
  assert.ok(!json.includes(JSON.stringify(aprovacao)));

  const dados = JSON.parse(json);
  assert.deepEqual(Object.keys(dados).sort(), ['registros', 'versao']);
  assert.equal(dados.versao, 1);
  assert.deepEqual(dados.registros, historico.registros);
  assert.deepEqual(historico.registros.map(({ acao, decisao, resultado }) => [
    acao, decisao, resultado,
  ]), [
    ['ler', 'permitida', 'sucesso'],
    ['mover', 'bloqueada', 'nao_executada'],
    ['mover', 'permitida', 'sucesso'],
    ['ler', 'permitida', 'falha'],
    ['desconhecida', 'bloqueada', 'nao_executada'],
  ]);

  const ids = new Set<string>();
  for (const registro of historico.registros) {
    assert.deepEqual(Object.keys(registro).sort(), [
      'acao', 'decisao', 'horario', 'idTarefa', 'resultado',
    ]);
    assert.match(registro.idTarefa, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    assert.equal(new Date(registro.horario).toISOString(), registro.horario);
    ids.add(registro.idTarefa);
  }
  assert.equal(ids.size, historico.registros.length);
});

test('um novo processo carrega o histórico sem reexecutar tarefas nem restaurar autorizações', (t) => {
  const pasta = criarPastaDeTeste(t);
  const historico = new HistoricoLocal(pasta);
  const motor = new MotorDeTarefas(['/dados'], { [origem]: 'conteúdo inicial' }, historico);
  const tarefa = { acao: 'mover', origem, destino };
  const destinoPendente = '/dados/destino-pendente.txt';
  const aprovacao = motor.aprovarMovimento(origem, destino);
  const aprovacaoPendente = motor.aprovarMovimento(origem, destinoPendente);
  assert.equal(motor.executar(tarefa).resultado, 'nao_executada');
  assert.equal(motor.executar({ acao: 'ler', caminho: destino }).resultado, 'falha');
  assert.equal(motor.executar({ ...tarefa, aprovacao }).resultado, 'sucesso');
  const registrosAnteriores = historico.registros;

  const processo = executarEmProcesso(`
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import { join } from 'node:path';

    const [pasta, moduloHistorico, moduloMotor, origem, destino, destinoPendente, aprovacaoPendente] =
      process.argv.slice(1);
    const arquivo = join(pasta, 'historico.json');
    const anterior = readFileSync(arquivo, 'utf8');
    const { HistoricoLocal } = await import(moduloHistorico);
    const { MotorDeTarefas } = await import(moduloMotor);
    const historico = new HistoricoLocal(pasta);
    const motor = new MotorDeTarefas([], { [origem]: 'conteúdo da nova sessão' }, historico);
    assert.deepEqual(motor.historico, []);
    assert.deepEqual(historico.registros, JSON.parse(anterior).registros);
    assert.equal(readFileSync(arquivo, 'utf8'), anterior);

    const tarefa = { acao: 'mover', origem, destino };
    assert.equal(motor.executar({ acao: 'ler', caminho: origem }).decisao, 'bloqueada');
    assert.equal(motor.executar({
      ...tarefa, destino: destinoPendente, aprovacao: aprovacaoPendente,
    }).decisao, 'bloqueada');
    const aprovacaoAtual = motor.aprovarMovimento(origem, destino);
    assert.equal(motor.executar({ ...tarefa, aprovacao: aprovacaoAtual }).resultado, 'sucesso');
    assert.equal(motor.historico.length, 3);
  `, pasta, origem, destino, destinoPendente, aprovacaoPendente);
  assert.equal(processo.status, 0, processo.stderr);

  const registros = new HistoricoLocal(pasta).registros;
  assert.deepEqual(registros.slice(0, 3), registrosAnteriores);
  assert.deepEqual(registros.slice(3).map(({ acao, resultado }) => [acao, resultado]), [
    ['ler', 'nao_executada'],
    ['mover', 'nao_executada'],
    ['mover', 'sucesso'],
  ]);
});

for (const modo of ['interrupcao', 'erro'] as const) {
  const nome = modo === 'interrupcao'
    ? 'preserva o último JSON quando o processo encerra antes do rename'
    : 'comunica uma falha no rename e preserva o último JSON';

  test(nome, (t) => {
    const pasta = criarPastaDeTeste(t);
    const arquivo = join(pasta, arquivoDeHistorico);
    const historico = new HistoricoLocal(pasta);
    const motor = new MotorDeTarefas(['/dados'], { [origem]: 'primeira leitura' }, historico);
    assert.equal(motor.executar(tarefaDeLeitura).resultado, 'sucesso');
    const jsonAnterior = readFileSync(arquivo, 'utf8');
    const registrosAnteriores = historico.registros;

    const processo = executarEmProcesso(`
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import { dirname, join } from 'node:path';

      const [pasta, moduloHistorico, moduloMotor, origem, modo] = process.argv.slice(1);
      const arquivo = join(pasta, 'historico.json');
      const anterior = fs.readFileSync(arquivo, 'utf8');
      let tentouRenomear = false;
      fs.renameSync = (temporario, destino) => {
        assert.equal(destino, arquivo);
        assert.equal(dirname(temporario), pasta);
        assert.notEqual(temporario, arquivo);
        assert.equal(fs.readFileSync(arquivo, 'utf8'), anterior);
        const preparado = JSON.parse(fs.readFileSync(temporario, 'utf8'));
        assert.equal(preparado.registros.length, 2);
        tentouRenomear = true;
        if (modo === 'interrupcao') process.exit(73);
        throw Object.assign(new Error('Falha de rename simulada'), { code: 'EPERM' });
      };
      syncBuiltinESMExports();

      const { HistoricoLocal } = await import(moduloHistorico);
      const { MotorDeTarefas } = await import(moduloMotor);
      const historico = new HistoricoLocal(pasta);
      const motor = new MotorDeTarefas(['/dados'], { [origem]: 'leitura interrompida' }, historico);
      const executar = () => motor.executar({ acao: 'ler', caminho: origem });
      if (modo === 'interrupcao') {
        executar();
        assert.fail('A gravação não chegou ao rename');
      } else {
        assert.throws(executar, /Não foi possível salvar o histórico local/);
        assert.equal(tentouRenomear, true);
        assert.deepEqual(motor.historico, []);
        assert.deepEqual(historico.registros, JSON.parse(anterior).registros);
      }
    `, pasta, origem, modo);

    assert.equal(processo.status, modo === 'interrupcao' ? 73 : 0, processo.stderr);
    assert.equal(readFileSync(arquivo, 'utf8'), jsonAnterior);
    if (modo === 'interrupcao') {
      assert.equal(readdirSync(pasta).filter((nome) => nome.endsWith('.tmp')).length, 1);
    } else {
      assert.deepEqual(readdirSync(pasta), [arquivoDeHistorico]);
    }

    const reaberto = new HistoricoLocal(pasta);
    assert.deepEqual(reaberto.registros, registrosAnteriores);
    const novoMotor = new MotorDeTarefas(['/dados'], { [origem]: 'leitura retomada' }, reaberto);
    assert.equal(novoMotor.executar(tarefaDeLeitura).resultado, 'sucesso');
    const registrosRetomados = new HistoricoLocal(pasta).registros;
    assert.equal(registrosRetomados.length, 2);
    assert.deepEqual(registrosRetomados.slice(0, 1), registrosAnteriores);
  });
}

test('rejeita JSON inválido, registro inválido e versão desconhecida sem sobrescrever', (t) => {
  const pasta = criarPastaDeTeste(t);
  const arquivo = join(pasta, arquivoDeHistorico);
  const historico = new HistoricoLocal(pasta);
  const motor = new MotorDeTarefas(['/dados'], { [origem]: 'leitura fictícia' }, historico);
  const exemplos = [
    '{"versao": 1,',
    JSON.stringify({ versao: 1, registros: [{ acao: 'ler', resultado: 'sucesso' }] }),
    JSON.stringify({ versao: 2, registros: [] }),
  ];

  for (const json of exemplos) {
    writeFileSync(arquivo, json);
    assert.throws(() => new HistoricoLocal(pasta), /Histórico local inválido/);
    assert.throws(() => motor.executar(tarefaDeLeitura), /Histórico local inválido/);
    assert.equal(readFileSync(arquivo, 'utf8'), json);
    assert.deepEqual(readdirSync(pasta), [arquivoDeHistorico]);
  }
});
