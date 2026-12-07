import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MotorDeTarefas } from './motor.mts';

const origem = '/dados/origem.txt';
const destino = '/dados/destino.txt';
const outraOrigem = '/dados/outro-arquivo.txt';
const outroDestino = '/dados/outro-destino.txt';

test('permite ler dentro da pasta autorizada e bloqueia caminhos fora dela', () => {
  const caminhoIrmao = '/dados-externos/arquivo.txt';
  const caminhoExterno = '/externo/arquivo.txt';
  const motor = new MotorDeTarefas(['/dados'], {
    [origem]: 'conteúdo autorizado',
    [caminhoIrmao]: 'conteúdo da pasta irmã',
    [caminhoExterno]: 'conteúdo externo',
  });

  const leitura = motor.executar({ acao: 'ler', caminho: origem });
  assert.equal(leitura.decisao, 'permitida');
  assert.equal(leitura.resultado, 'sucesso');
  assert.equal(leitura.conteudo, 'conteúdo autorizado');

  for (const caminho of [caminhoIrmao, caminhoExterno, '/dados/../externo/arquivo.txt']) {
    const registro = motor.executar({ acao: 'ler', caminho });
    assert.equal(registro.decisao, 'bloqueada');
    assert.equal(registro.resultado, 'nao_executada');
    assert.equal(registro.conteudo, undefined);
    assert.ok(registro.motivo);
  }
});

test('bloqueia movimento sem aprovação e preserva o estado fictício', () => {
  const motor = new MotorDeTarefas(['/dados'], { [origem]: 'conteúdo original' });

  const registro = motor.executar({ acao: 'mover', origem, destino });
  assert.equal(registro.decisao, 'bloqueada');
  assert.equal(registro.resultado, 'nao_executada');
  assert.ok(registro.motivo);
  assert.deepEqual(motor.historico, [registro]);
  assert.equal(motor.executar({ acao: 'ler', caminho: origem }).conteudo, 'conteúdo original');
  assert.equal(motor.executar({ acao: 'ler', caminho: destino }).resultado, 'falha');
});

test('vincula a aprovação ao par exato e permite um único movimento', () => {
  const motor = new MotorDeTarefas(['/dados'], {
    [origem]: 'conteúdo original',
    [outraOrigem]: 'outro conteúdo',
  });
  const aprovacao = motor.aprovarMovimento(origem, destino);

  const tentativaComOutraOrigem = motor.executar({
    acao: 'mover', origem: outraOrigem, destino, aprovacao,
  });
  const tentativaComOutroDestino = motor.executar({
    acao: 'mover', origem, destino: outroDestino, aprovacao,
  });
  for (const tentativa of [tentativaComOutraOrigem, tentativaComOutroDestino]) {
    assert.equal(tentativa.decisao, 'bloqueada');
    assert.equal(tentativa.resultado, 'nao_executada');
  }

  const tarefa = { acao: 'mover', origem, destino } as const;
  const movimento = motor.executar({ ...tarefa, aprovacao });
  assert.equal(movimento.decisao, 'permitida');
  assert.equal(movimento.resultado, 'sucesso');
  assert.deepEqual(movimento.tarefa, tarefa);

  const repeticao = motor.executar({ ...tarefa, aprovacao });
  assert.equal(repeticao.decisao, 'bloqueada');
  assert.equal(repeticao.resultado, 'nao_executada');
  assert.deepEqual(motor.historico, [
    tentativaComOutraOrigem, tentativaComOutroDestino, movimento, repeticao,
  ]);

  assert.equal(motor.executar({ acao: 'ler', caminho: origem }).resultado, 'falha');
  assert.equal(motor.executar({ acao: 'ler', caminho: destino }).conteudo, 'conteúdo original');
  assert.equal(motor.executar({ acao: 'ler', caminho: outraOrigem }).conteudo, 'outro conteúdo');
  assert.equal(motor.executar({ acao: 'ler', caminho: outroDestino }).resultado, 'falha');
});

test('registra bloqueio para ações desconhecidas e tarefas malformadas', () => {
  const motor = new MotorDeTarefas(['/dados'], { [origem]: 'conteúdo original' });
  const tarefasInvalidas = [
    null,
    { acao: 'desconhecida', caminho: origem },
    { acao: 'ler', caminho: 42 },
    { acao: 'mover', origem },
  ];

  const registros = tarefasInvalidas.map((tarefa) => motor.executar(tarefa));
  for (const registro of registros) {
    assert.equal(registro.decisao, 'bloqueada');
    assert.equal(registro.resultado, 'nao_executada');
    assert.equal(registro.tarefa, null);
    assert.ok(registro.motivo);
  }
  assert.deepEqual(motor.historico, registros);
});

test('registra a falha de leitura de um arquivo inexistente', () => {
  const motor = new MotorDeTarefas(['/dados'], {});
  const registro = motor.executar({ acao: 'ler', caminho: origem });

  assert.equal(registro.decisao, 'permitida');
  assert.equal(registro.resultado, 'falha');
  assert.equal(registro.conteudo, undefined);
  assert.ok(registro.motivo);
  assert.deepEqual(motor.historico, [registro]);
});

test('registra a falha de movimento e consome a aprovação sem alterar os arquivos', () => {
  const motor = new MotorDeTarefas(['/dados'], {
    [origem]: 'conteúdo original',
    [destino]: 'conteúdo existente',
  });
  const aprovacao = motor.aprovarMovimento(origem, destino);
  const tarefa = { acao: 'mover', origem, destino, aprovacao };

  const falha = motor.executar(tarefa);
  assert.equal(falha.decisao, 'permitida');
  assert.equal(falha.resultado, 'falha');
  assert.ok(falha.motivo);

  const repeticao = motor.executar(tarefa);
  assert.equal(repeticao.decisao, 'bloqueada');
  assert.equal(repeticao.resultado, 'nao_executada');
  assert.deepEqual(motor.historico, [falha, repeticao]);

  assert.equal(motor.executar({ acao: 'ler', caminho: origem }).conteudo, 'conteúdo original');
  assert.equal(motor.executar({ acao: 'ler', caminho: destino }).conteudo, 'conteúdo existente');
});
