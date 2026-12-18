/* ============================================================
   BARBER DANIEL'S — PAINEL DO BARBEIRO (admin)
   ------------------------------------------------------------
   Agenda, serviços/preços e horários de funcionamento.
   O acesso é validado em duas camadas: aqui (papel = admin)
   e no banco (Row Level Security).
============================================================ */

'use strict';

const Estado = {
  sessao: null,
  ehAdmin: false,
  meuBarbeiro: null, // id do barbeiro funcionário logado (modo restrito), ou null
};

/* ============================================================
   AUTENTICAÇÃO E CONTROLE DE ACESSO
============================================================ */
const AuthAdmin = {
  async init() {
    $('#form-entrar').addEventListener('submit', (e) => this.entrar(e));
    $('#botao-sair').addEventListener('click', () => sb.auth.signOut());
    $('#botao-tentar-acesso').addEventListener('click', () => window.location.reload());
    $('#link-esqueci-senha').addEventListener('click', () => this.mostrarRecuperar());
    $('#link-voltar-entrar').addEventListener('click', () => this.mostrarLogin());
    $('#form-recuperar').addEventListener('submit', (e) => this.recuperarSenha(e));

    sb.auth.onAuthStateChange((_evento, sessao) => {
      Estado.sessao = sessao;
      this.avaliarAcesso();
    });

    const { data } = await sb.auth.getSession();
    Estado.sessao = data.session;
    await this.avaliarAcesso();
  },

  async entrar(evento) {
    evento.preventDefault();
    const erroEl = $('#erro-auth');
    const email = $('#entrar-email').value.trim();
    const senha = $('#entrar-senha').value;
    // O form é novalidate: sem isso, campo vazio ia pro servidor e voltava
    // como "Email ou senha incorretos".
    if (!email || !senha) {
      erroEl.textContent = 'Digite seu email e sua senha.';
      erroEl.hidden = false;
      return;
    }

    const botao = $('button[type="submit"]', evento.target);
    botao.classList.add('carregando');
    botao.disabled = true;
    erroEl.hidden = true;

    const { error } = await sb.auth.signInWithPassword({ email, password: senha });

    botao.classList.remove('carregando');
    botao.disabled = false;

    if (error) {
      // 400 = credencial errada. Sem internet (status 0), 429 e 5xx não são culpa da senha.
      erroEl.textContent = error.status === 400
        ? 'Email ou senha incorretos.'
        : 'Não deu para entrar agora. Confira a internet e tente de novo.';
      erroEl.hidden = false;
    }
  },

  mostrarLogin() {
    $('#form-entrar').hidden = false;
    $('#form-recuperar').hidden = true;
    $('#erro-auth').hidden = true;
    $('#info-auth').hidden = true;
  },

  mostrarRecuperar() {
    $('#form-entrar').hidden = true;
    $('#form-recuperar').hidden = false;
    $('#erro-auth').hidden = true;
    $('#info-auth').hidden = true;
  },

  async recuperarSenha(evento) {
    evento.preventDefault();
    const botao = $('button[type="submit"]', evento.target);
    botao.classList.add('carregando');
    botao.disabled = true;

    const { error } = await sb.auth.resetPasswordForEmail($('#recuperar-email').value.trim(), {
      redirectTo: `${window.location.origin}/redefinir-senha.html`,
    });

    botao.classList.remove('carregando');
    botao.disabled = false;

    // Mensagem genérica sempre — não revela se o email tem conta ou não
    const info = $('#info-auth');
    if (error && error.status !== 429) {
      $('#erro-auth').textContent = 'Não foi possível enviar o link agora. Tente novamente em instantes.';
      $('#erro-auth').hidden = false;
      return;
    }
    info.textContent = 'Se esse email tiver uma conta, enviamos um link para redefinir a senha.';
    info.hidden = false;
    evento.target.reset();
  },

  /** Decide qual tela mostrar e tira o "Verificando acesso…" da frente */
  async avaliarAcesso() {
    try {
      await this.decidirTela();
    } finally {
      $('#verificando-acesso').hidden = true;
    }
  },

  /** Login, painel, "sem acesso" ou "sem conexão" */
  async decidirTela() {
    const login = $('#area-auth');
    const painel = $('#painel-admin');
    const semAcesso = $('#sem-acesso');
    const usuario = $('#area-usuario');
    const falhaAcesso = $('#falha-acesso');
    falhaAcesso.hidden = true;

    if (!Estado.sessao) {
      this.liberadoPara = null;
      painel.hidden = true;
      semAcesso.hidden = true;
      usuario.hidden = true;
      // Sessão ainda guardada no aparelho, mas o supabase-js não conseguiu
      // renová-la (internet oscilando): NÃO é "deslogado". Ele tenta de novo
      // sozinho (a cada 30s e ao voltar pro app) e o painel abre quando conseguir.
      // Sessão inválida de verdade é apagada por ele, e aí cai no login.
      let guardada = false;
      try { guardada = Boolean(localStorage.getItem('sb-barberdaniels-admin')); } catch { /* sem storage */ }
      login.hidden = guardada;
      falhaAcesso.hidden = !guardada;
      return;
    }

    // Admin é por barbearia: a mesma conta pode administrar várias unidades.
    // Aqui só decidimos o que mostrar — quem garante de verdade é a RLS,
    // que usa essa mesma função nas policies.
    const usuarioId = Estado.sessao.user.id;
    const [{ data: ehAdmin, error: erroAdmin }, { data: meuBarbeiro, error: erroBarbeiro }, { data: perfil }] = await Promise.all([
      sb.rpc('sou_admin_de', { p_barbearia: BARBEARIA_ID }),
      sb.rpc('meu_barbeiro', { p_barbearia: BARBEARIA_ID }),
      sb.from('perfis').select('nome').eq('id', usuarioId).maybeSingle(),
    ]);

    // Falha na consulta (internet voltando, token vencendo) não é "sem acesso".
    // Sem conseguir renovar o token, o supabase-js manda a chave anônima e o
    // banco responde false SEM erro — por isso também conferimos a sessão.
    const negado = ehAdmin !== true && !meuBarbeiro;
    const falhou = Boolean(erroAdmin || erroBarbeiro) || (negado && !(await sb.auth.getSession()).data.session);
    if (Estado.sessao?.user.id !== usuarioId) return; // saiu/trocou de conta no meio
    if (falhou || negado) {
      // Painel já liberado pra esta conta: fica como está (a RLS protege os dados)
      if (this.liberadoPara === usuarioId) return;
      if (falhou) {
        login.hidden = true;
        painel.hidden = true;
        semAcesso.hidden = true;
        falhaAcesso.hidden = false;
        return;
      }
    }
    this.liberadoPara = negado ? null : usuarioId;

    Estado.ehAdmin = ehAdmin === true;
    Estado.meuBarbeiro = Estado.ehAdmin ? null : meuBarbeiro || null;
    // Barbeiro funcionário (Nicolas): mesmo painel, só Agenda e Relatórios
    // dele, sem nenhum botão de ação. Esconder é só conforto visual — quem
    // barra de verdade é a RLS (ele só lê o que é dele e não escreve nada).
    document.body.classList.toggle('modo-barbeiro', Boolean(Estado.meuBarbeiro));
    usuario.hidden = false;
    $('#usuario-nome').textContent = perfil?.nome || Estado.sessao.user.email;
    login.hidden = true;

    if (Estado.ehAdmin) {
      painel.hidden = false;
      semAcesso.hidden = true;
      Agenda.carregar();
      Relatorios.carregar();
      Servicos.carregar();
      Assinantes.carregar();
      Barbeiros.carregar(); // popula barbeiros e, em seguida, o seletor + horários
    } else if (Estado.meuBarbeiro) {
      painel.hidden = false;
      semAcesso.hidden = true;
      const { data: barbeiro } = await sb.from('barbeiros').select('*').eq('id', Estado.meuBarbeiro).maybeSingle();
      Agenda.popularSeletor(barbeiro ? [barbeiro] : []);
      Relatorios.carregar();
    } else {
      painel.hidden = true;
      semAcesso.hidden = false;
    }
  },
};

/** Mensagem de feedback temporária do painel (tipo: 'info' | 'erro') */
function feedback(texto, tipo = 'info') {
  const el = $('#feedback-admin');
  el.textContent = texto;
  el.classList.toggle('app-erro', tipo === 'erro');
  el.classList.toggle('app-info', tipo !== 'erro');
  el.hidden = false;
  window.clearTimeout(feedback._timer);
  feedback._timer = window.setTimeout(() => (el.hidden = true), 4000);
}

/**
 * Trava a rolagem do fundo enquanto pelo menos um modal está aberto. Usa
 * contador em vez de um simples on/off: o Modo livre abre por cima do Novo
 * Agendamento, então fechar o de cima não pode destravar a rolagem enquanto
 * o de baixo ainda está na tela.
 *
 * `overflow: hidden` no body NÃO trava o toque no Safari do iPhone — é uma
 * peculiaridade conhecida do iOS (funciona em desktop, não em touch). O
 * jeito que realmente funciona lá é tirar o body do fluxo rolável de
 * verdade: position:fixed nele, guardando a posição de rolagem atual pra
 * devolver exatamente onde estava ao destravar.
 */
let travasRolagem = 0;
let scrollAntesDeTravar = 0;
function travarRolagem() {
  if (travasRolagem++ === 0) {
    scrollAntesDeTravar = window.scrollY;
    document.body.style.position = 'fixed';
    document.body.style.top = `-${scrollAntesDeTravar}px`;
    document.body.style.left = '0';
    document.body.style.right = '0';
    // position:fixed sem largura deixa o body encolher pro tamanho do
    // conteúdo (shrink-to-fit) — sem isso a página atrás do modal quebra
    // visualmente enquanto travada.
    document.body.style.width = '100%';
  }
}
function destravarRolagem() {
  travasRolagem = Math.max(0, travasRolagem - 1);
  if (travasRolagem === 0) {
    document.body.style.position = '';
    document.body.style.top = '';
    document.body.style.left = '';
    document.body.style.right = '';
    document.body.style.width = '';
    window.scrollTo(0, scrollAntesDeTravar);
  }
}

/**
 * Modal de confirmação dentro do site (substitui window.confirm).
 * Retorna uma Promise que resolve true (confirmar) ou false (voltar/fechar).
 */
function confirmar({ titulo = 'Tem certeza?', texto = '', confirmarLabel = 'Confirmar' } = {}) {
  return new Promise((resolve) => {
    const modal = $('#modal-confirma');
    const btnOk = $('#modal-confirmar');
    const fechaveis = [...modal.querySelectorAll('[data-fechar-modal]')];

    $('#modal-titulo').textContent = titulo;
    $('#modal-texto').textContent = texto;
    btnOk.textContent = confirmarLabel;

    modal.hidden = false;
    travarRolagem();
    $('#modal-titulo').focus(); // foco no diálogo (leitores de tela / Esc)

    const encerrar = (resultado) => {
      modal.hidden = true;
      destravarRolagem();
      btnOk.removeEventListener('click', aoConfirmar);
      fechaveis.forEach((el) => el.removeEventListener('click', aoVoltar));
      document.removeEventListener('keydown', aoTeclar);
      resolve(resultado);
    };
    const aoConfirmar = () => encerrar(true);
    const aoVoltar = () => encerrar(false);
    const aoTeclar = (e) => { if (e.key === 'Escape') encerrar(false); };

    btnOk.addEventListener('click', aoConfirmar);
    fechaveis.forEach((el) => el.addEventListener('click', aoVoltar));
    document.addEventListener('keydown', aoTeclar);
  });
}

/**
 * Modal de um número só, dentro do site (window.prompt no celular abre o
 * pop-up feio do navegador). Resolve null se o barbeiro voltar/fechar.
 * `interpretar` recebe o texto digitado e devolve o valor final.
 */
function pedirNumero({ titulo, texto, prefixo, valorInicial, rotuloSalvar, aria, interpretar }) {
  return new Promise((resolve) => {
    const modal = $('#modal-valor');
    const form = $('#form-valor');
    const input = $('#modal-valor-input');
    const fechaveis = [...modal.querySelectorAll('[data-fechar-valor]')];

    $('#modal-valor-titulo').textContent = titulo;
    $('#modal-valor-texto').innerHTML = texto;
    $('#modal-valor-prefixo').textContent = prefixo;
    $('#modal-valor-salvar').textContent = rotuloSalvar;
    input.setAttribute('aria-label', aria);
    input.value = valorInicial;
    modal.hidden = false;
    travarRolagem();
    input.focus();
    input.select();

    const encerrar = (resultado) => {
      modal.hidden = true;
      destravarRolagem();
      form.removeEventListener('submit', aoSalvar);
      fechaveis.forEach((el) => el.removeEventListener('click', aoVoltar));
      document.removeEventListener('keydown', aoTeclar);
      resolve(resultado);
    };
    const aoSalvar = (e) => {
      e.preventDefault();
      encerrar(interpretar(input.value));
    };
    const aoVoltar = () => encerrar(null);
    const aoTeclar = (e) => { if (e.key === 'Escape') encerrar(null); };

    form.addEventListener('submit', aoSalvar);
    fechaveis.forEach((el) => el.addEventListener('click', aoVoltar));
    document.addEventListener('keydown', aoTeclar);
  });
}

/**
 * Histórico do cliente (toque no nome, na agenda): últimos 30 agendamentos com
 * serviço, quando, barbeiro e status. Só leitura — uma consulta por abertura
 * (rpc historico_cliente, que respeita a RLS de quem está logado).
 */
let historicoSeq = 0;
async function abrirHistoricoCliente({ clienteId, celular, nome }) {
  const modal = $('#modal-historico');
  const lista = $('#modal-historico-lista');
  const resumo = $('#modal-historico-resumo');
  const minha = ++historicoSeq; // resposta de uma abertura antiga não sobrescreve a atual
  $('#modal-historico-titulo').textContent = nome;
  resumo.textContent = '';
  lista.innerHTML = '<p class="app-carregando">Carregando…</p>';
  modal.hidden = false;
  travarRolagem();
  $('#modal-historico-titulo').focus();

  const fechaveis = [...modal.querySelectorAll('[data-fechar-historico]')];
  const fechar = () => {
    modal.hidden = true;
    destravarRolagem();
    fechaveis.forEach((el) => el.removeEventListener('click', fechar));
    document.removeEventListener('keydown', aoTeclar);
  };
  const aoTeclar = (e) => { if (e.key === 'Escape') fechar(); };
  fechaveis.forEach((el) => el.addEventListener('click', fechar));
  document.addEventListener('keydown', aoTeclar);

  const { data, error } = await sb.rpc('historico_cliente', {
    p_cliente_id: clienteId || null, p_celular: celular || null, p_nome: nome,
  });
  if (minha !== historicoSeq || modal.hidden) return;
  if (error) {
    lista.innerHTML = '<p class="app-erro">Não foi possível carregar o histórico.</p>';
    return;
  }
  if (!data.length) {
    lista.innerHTML = '<p class="app-aviso-passo">Nenhum agendamento encontrado.</p>';
    return;
  }
  const conta = (st) => data.filter((a) => a.status === st).length;
  const partes = [`${data.length} agendamento${data.length > 1 ? 's' : ''}${data.length === 30 ? ' (os 30 mais recentes)' : ''}`];
  if (conta('cancelado')) partes.push(`${conta('cancelado')} cancelado${conta('cancelado') > 1 ? 's' : ''}`);
  if (conta('falta')) partes.push(`${conta('falta')} falta${conta('falta') > 1 ? 's' : ''}`);
  resumo.textContent = partes.join(' · ');
  lista.innerHTML = data.map((a) => `
    <div class="historico__item">
      <div class="historico__info">
        <strong>${a.via_assinatura ? '<span class="cartao-agendamento__coroa" title="Pelo plano mensal">♛</span> ' : ''}${escaparHtml(a.servicos || 'Serviço não informado')}</strong>
        <span>${formatarDataHora(a.inicio)}${a.barbeiro ? ` · ${escaparHtml(a.barbeiro)}` : ''}</span>
      </div>
      <span class="etiqueta-status etiqueta-status--${a.status}">${ROTULO_STATUS[a.status] || a.status}</span>
    </div>`).join('');
}

/** Valor cobrado, em CENTAVOS (mostra e lê reais: "35,50"). 0 = falta. */
function pedirValor(centavosAtuais) {
  return pedirNumero({
    titulo: 'Valor do atendimento',
    texto: 'Informe quanto foi cobrado. Deixe <strong>0</strong> para marcar como falta.',
    prefixo: 'R$',
    valorInicial: (centavosAtuais / 100).toFixed(2).replace('.', ','),
    rotuloSalvar: 'Salvar valor',
    aria: 'Valor em reais',
    // Aceita "35", "35,50" e "35.50"; qualquer lixo vira 0 (= falta).
    interpretar: (txt) => {
      const reais = parseFloat(txt.replace(/\s/g, '').replace(',', '.'));
      return Number.isFinite(reais) && reais > 0 ? Math.round(reais * 100) : 0;
    },
  });
}

/** Duração em MINUTOS. Devolve null se o valor digitado não fizer sentido. */
function pedirDuracao(minutosAtuais, { titulo = 'Tempo do atendimento', texto = 'Quantos minutos esse atendimento vai durar? O horário de término e os horários livres do dia se ajustam sozinhos.' } = {}) {
  return pedirNumero({
    titulo,
    texto,
    prefixo: 'min',
    valorInicial: String(minutosAtuais),
    rotuloSalvar: 'Salvar tempo',
    aria: 'Duração em minutos',
    interpretar: (txt) => {
      const min = parseInt(txt.replace(/\D/g, ''), 10);
      return Number.isFinite(min) && min >= 5 && min <= 240 ? min : null;
    },
  });
}

/* ============================================================
   MENSALIDADE PAGA
   A partir de out/2026 a mensalidade do assinante só entra no faturamento
   quando o Daniel marca "pago" — antes disso (setembro) tudo era somado
   automaticamente, e o relatório daquele mês continua assim.
============================================================ */
const INICIO_MENSALIDADE_PAGA = '2026-10-01';

/** "2026-10-01" a partir de um "2026-10-17" */
const mesDoDia = (ymd) => `${ymd.slice(0, 7)}-01`;

const NOMES_MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
  'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const nomeDoMes = (mes) => NOMES_MESES[Number(mes.slice(5, 7)) - 1];

/** Marca/desmarca a mensalidade de um mês. Um registro por assinatura por
 * mês — marcar pela aba Assinantes ou pelo cartão ♛ da agenda é a mesma
 * coisa. Devolve true se mudou algo. */
async function alternarPagamento(assinaturaId, mes, pago) {
  if (pago) {
    const ok = await confirmar({
      titulo: 'Desmarcar pagamento?',
      texto: `A mensalidade de ${nomeDoMes(mes)} sai do faturamento.`,
      confirmarLabel: 'Sim, desmarcar',
    });
    if (!ok) return false;
    const { error } = await sb.from('pagamentos_assinatura').delete()
      .eq('assinatura_id', assinaturaId).eq('mes', mes);
    if (error) { feedback('Não foi possível desmarcar. Tente novamente.', 'erro'); return false; }
    feedback(`Pagamento de ${nomeDoMes(mes)} desmarcado.`);
    return true;
  }
  // barbearia e valor são preenchidos pelo banco (trigger), não daqui
  const { error } = await sb.from('pagamentos_assinatura').insert({ assinatura_id: assinaturaId, mes });
  // 23505 = já estava pago (marcado em outra aba/aparelho) — o objetivo foi atingido
  if (error && error.code !== '23505') { feedback('Não foi possível marcar como pago. Tente novamente.', 'erro'); return false; }
  feedback(`Mensalidade de ${nomeDoMes(mes)} marcada como paga.`);
  return true;
}

/** Depois de marcar/desmarcar, tudo que mostra pagamento se atualiza junto. */
function aposPagamento() {
  Agenda.carregar();
  Assinantes.carregar();
  Relatorios.carregar();
}

/* ============================================================
   AGENDA
============================================================ */
const Agenda = {
  barbeiros: [],
  dia: null, // "yyyy-mm-dd" no fuso da barbearia

  init() {
    this.dia = partesNoFuso(new Date()).ymd;
    $('#agenda-barbeiro')?.addEventListener('change', () => this.carregar());
    // Delegado: os dias e as setas de semana são recriados a cada render de montarFaixaSemana()
    $('#agenda-semana')?.addEventListener('click', (e) => {
      const semana = e.target.closest('[data-semana]');
      if (semana) return this.mudarSemana(parseInt(semana.dataset.semana, 10));
      if (e.target.closest('.agenda-semana__hoje')) return this.irParaHoje();
      const dia = e.target.closest('[data-dia]');
      if (dia) { this.dia = dia.dataset.dia; this.carregar(); }
    });
    $('#limpar-finalizados')?.addEventListener('click', () => this.limparFinalizados());
    $('#agenda-sair')?.addEventListener('click', () => sb.auth.signOut());
    // Girar o celular muda a quebra de linha e, com ela, a altura dos cartões —
    // sem remedir, o conteúdo de um deles voltaria a ficar cortado.
    let repos;
    window.addEventListener('resize', () => {
      clearTimeout(repos);
      repos = setTimeout(() => this.posicionarBlocos($('#lista-agenda')), 150);
    });
  },

  /** Preenche o seletor de barbeiros; chamado por Barbeiros.carregar() */
  popularSeletor(barbeiros) {
    this.barbeiros = barbeiros || [];
    const seletor = $('#agenda-barbeiro');
    if (!seletor) return;
    const anterior = seletor.value;

    if (!this.barbeiros.length) {
      seletor.innerHTML = '';
      $('#agenda-resumo').innerHTML = '';
      $('#lista-agenda').innerHTML = '<p class="app-aviso-passo">Cadastre um barbeiro na aba Barbeiros para ver a agenda.</p>';
      return;
    }

    seletor.innerHTML = this.barbeiros.map((b) => `<option value="${b.id}">${escaparHtml(b.nome)}</option>`).join('');
    if (anterior && this.barbeiros.some((b) => b.id === anterior)) seletor.value = anterior;
    this.carregar();
  },

  mudarSemana(delta) {
    const d = new Date(`${this.dia}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + delta * 7);
    this.dia = d.toISOString().slice(0, 10);
    this.carregar();
  },

  irParaHoje() {
    this.dia = partesNoFuso(new Date()).ymd;
    this.carregar();
  },

  /** Domingo (yyyy-mm-dd) da semana que contém o dia informado */
  domingoDaSemana(ymd) {
    const d = new Date(`${ymd}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - d.getUTCDay());
    return d.toISOString().slice(0, 10);
  },

  /** Cabeçalho com o intervalo da semana (calendário + setas) e a faixa de 7 dias clicáveis */
  montarFaixaSemana() {
    const area = $('#agenda-semana');
    if (!area) return;
    const domingo = this.domingoDaSemana(this.dia);
    const dias = [...Array(7)].map((_, i) => {
      const d = new Date(`${domingo}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + i);
      return d.toISOString().slice(0, 10);
    });
    const rotulo = (ymd) => {
      const d = new Date(`${ymd}T12:00:00Z`);
      return `${d.getUTCDate()} ${MESES_CURTOS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    };

    area.innerHTML = `
      <div class="agenda-semana__cabecalho">
        <button class="agenda-semana__hoje" type="button" title="Ir para hoje" aria-label="Ir para hoje">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>
        </button>
        <span class="agenda-semana__intervalo">${rotulo(dias[0])} à ${rotulo(dias[6])}</span>
        <button class="agenda-nav__seta" type="button" data-semana="-1" aria-label="Semana anterior">‹</button>
        <button class="agenda-nav__seta" type="button" data-semana="1" aria-label="Próxima semana">›</button>
      </div>
      <div class="agenda-semana__dias">
        ${dias.map((ymd) => {
          const d = new Date(`${ymd}T12:00:00Z`);
          const ativo = ymd === this.dia;
          const temAgendamento = this._diasComAgendamento?.has(ymd);
          return `<button class="agenda-semana__dia${ativo ? ' agenda-semana__dia--ativo' : ''}" type="button" data-dia="${ymd}">
            <span class="agenda-semana__abrev">${DIAS_CURTOS[d.getUTCDay()].toUpperCase()}</span>
            <span class="agenda-semana__numero">${d.getUTCDate()}</span>
            <span class="agenda-semana__ponto"${temAgendamento ? '' : ' hidden'}></span>
          </button>`;
        }).join('')}
      </div>`;
  },

  /** Quais dias da semana em exibição têm agendamento — só para os pontinhos da faixa. Cacheado por barbeiro+semana. */
  async atualizarPontosSemana(barbeiroId, domingo) {
    const chave = `${barbeiroId}:${domingo}`;
    if (this._semanaPontosCarregada === chave) return;
    const inicio = new Date(`${domingo}T00:00:00${OFFSET}`);
    const fim = new Date(inicio.getTime() + 7 * 86400000);
    const { data, error } = await sb.from('agendamentos')
      .select('inicio')
      .eq('barbearia_id', BARBEARIA_ID)
      .eq('barbeiro_id', barbeiroId)
      .neq('status', 'cancelado')
      .gte('inicio', inicio.toISOString())
      .lt('inicio', fim.toISOString());
    // a tela pode ter mudado de semana/barbeiro enquanto isto rodava — só aplica se ainda é o que está em exibição
    if (error || this.domingoDaSemana(this.dia) !== domingo || $('#agenda-barbeiro')?.value !== barbeiroId) return;
    this._semanaPontosCarregada = chave;
    this._diasComAgendamento = new Set(data.map((a) => partesNoFuso(new Date(a.inicio)).ymd));
    this.montarFaixaSemana();
  },

  async carregar() {
    const barbeiroId = $('#agenda-barbeiro')?.value;
    const area = $('#lista-agenda');
    if (!barbeiroId) return; // popularSeletor já mostrou o aviso de "sem barbeiro"

    this.montarFaixaSemana();
    this.atualizarPontosSemana(barbeiroId, this.domingoDaSemana(this.dia)); // roda em paralelo, redesenha a faixa quando os pontinhos chegarem
    area.innerHTML = '<p class="app-carregando">Carregando agenda…</p>';
    this.carregarResumo(barbeiroId);

    const diaSemana = new Date(`${this.dia}T12:00:00Z`).getUTCDay();
    const inicioDia = new Date(`${this.dia}T00:00:00${OFFSET}`);
    const fimDia = new Date(inicioDia.getTime() + 86400000);

    const [agendamentosRes, horarioRes, bloqueiosRes] = await Promise.all([
      sb.from('agendamentos')
        .select('id, inicio, fim, status, via_assinatura, valor_centavos, cliente_id, cliente_nome, cliente_celular, agendamento_servicos(preco_centavos, servicos(nome)), perfis(nome, celular)')
        .eq('barbearia_id', BARBEARIA_ID)
        .eq('barbeiro_id', barbeiroId)
        // cancelado e falta liberam o horário pro banco (só 'confirmado' conta
        // como ocupado em horarios_ocupados()) — um cliente pode legitimamente
        // reagendar em cima de uma falta antiga. Sem excluir 'falta' aqui, o
        // card fantasma do no-show ficava desenhado por cima do agendamento
        // novo que ocupou o mesmo horário.
        .not('status', 'in', '(cancelado,falta)')
        .gte('inicio', inicioDia.toISOString())
        .lt('inicio', fimDia.toISOString())
        .order('inicio', { ascending: true }),
      // Expediente do dia: o semanal, ou o horário especial do período (ex.: 20 a 31/12)
      sb.rpc('horario_do_dia', { p_barbeiro: barbeiroId, p_dia: this.dia }).then(({ data, error }) => ({ data: data?.[0] || null, error })),
      sb.from('bloqueios').select('id, inicio, fim, motivo')
        .eq('barbeiro_id', barbeiroId)
        .lt('inicio', fimDia.toISOString())
        .gt('fim', inicioDia.toISOString()),
    ]);

    if (agendamentosRes.error || horarioRes.error) {
      area.innerHTML = '<p class="app-erro">Erro ao carregar a agenda.</p>';
      return;
    }

    // O almoço não é uma tabela própria — é só um horário fixo em barbeiros.almoco_*
    // (mesma config pros 7 dias). Só vira card no dia em que ele realmente cai
    // dentro do expediente: num dia que abre depois do fim do almoço (ex.:
    // segunda 14h–18h) ele não existe de verdade, e mostrar um card ali seria
    // o mesmo horário-fantasma que já corrigimos no horário de fechamento.
    const barbeiro = this.barbeiros.find((b) => b.id === barbeiroId);
    const h = horarioRes.data;
    let almoco = null;
    if (barbeiro?.almoco_inicio && barbeiro?.almoco_fim && h && !h.fechado && h.abre && h.fecha) {
      const abre = new Date(`${this.dia}T${h.abre}${OFFSET}`).getTime();
      const fecha = new Date(`${this.dia}T${h.fecha}${OFFSET}`).getTime();
      const almIni = new Date(`${this.dia}T${barbeiro.almoco_inicio}${OFFSET}`).getTime();
      const almFim = new Date(`${this.dia}T${barbeiro.almoco_fim}${OFFSET}`).getTime();
      if (almIni < fecha && almFim > abre) almoco = { inicio: Math.max(almIni, abre), fim: Math.min(almFim, fecha) };
    }

    const pagamentos = await this.carregarPagamentos(agendamentosRes.data);
    this.pagamentos = pagamentos; // junto do render: outra carga em paralelo não troca o mês por baixo
    area.innerHTML = this.montarLinhaDoTempo(agendamentosRes.data, horarioRes.data, bloqueiosRes.data || [], almoco);
    this.posicionarBlocos(area);
    this.ligarAcoes(area);
  },

  /** Pro botão "pago" dos cartões ♛: qual assinatura é de cada cliente e
   * quais já pagaram o mês do dia exibido. Só busca se houver visita de
   * plano no dia e o mês já estiver na regra nova (out/2026 em diante). O
   * barbeiro funcionário não vê isso (e a RLS nem deixaria). */
  async carregarPagamentos(agendamentos) {
    const mes = mesDoDia(this.dia);
    if (Estado.meuBarbeiro || mes < INICIO_MENSALIDADE_PAGA || !agendamentos.some((a) => a.via_assinatura)) return null;

    const [assinantes, pagos] = await Promise.all([
      sb.rpc('assinantes_admin', { p_barbearia: BARBEARIA_ID }),
      sb.from('pagamentos_assinatura').select('assinatura_id').eq('barbearia_id', BARBEARIA_ID).eq('mes', mes),
    ]);
    if (assinantes.error || pagos.error) return null; // sem o botão, mas a agenda aparece normal
    return {
      mes,
      assinaturaDe: new Map((assinantes.data || []).filter((a) => a.usuario_id).map((a) => [a.usuario_id, a.id])),
      pagos: new Set((pagos.data || []).map((p) => p.assinatura_id)),
    };
  },

  /** Aplica as posições da linha do tempo (top/altura em px) por CSSOM.
   * Tem que ser aqui, e não em style="" no HTML: o CSP do site (ver _headers)
   * usa style-src sem 'unsafe-inline', então atributo style inline é
   * silenciosamente descartado — no Cloudflare, que serve esse cabeçalho,
   * todos os cartões caíam no mesmo ponto, um por cima do outro. Pelo JS a
   * mesma política permite. */
  posicionarBlocos(area) {
    const linha = $('.linha-tempo', area);
    if (!linha) return;

    const GAP = 6;
    const blocos = $$('.linha-tempo__bloco', linha);

    // 1) Mede a altura que cada cartão precisa pro conteúdo aparecer inteiro
    //    (sem altura fixa, quem manda é o conteúdo).
    blocos.forEach((b) => { b.style.height = ''; b.style.top = `${b.dataset.top}px`; });
    const naturais = blocos.map((b) => b.offsetHeight);

    // 2) Caminha pela régua em ordem de horário. Cada cartão fica na altura do
    //    seu horário real; se o anterior for comprido demais e invadir, empurra
    //    pra baixo — e o empurrão vira um deslocamento que todo mundo dali pra
    //    frente herda, então a ordem continua certa e nada se sobrepõe. Um
    //    atendimento curto nunca corta o próprio conteúdo: a página só fica
    //    mais alta, que é o combinado.
    const itens = [
      ...$$('.linha-tempo__marca', linha).map((el) => ({ el, top: +el.dataset.top, marca: true })),
      ...blocos.map((el, i) => ({ el, top: +el.dataset.top, altura: Math.max(+el.dataset.altura, naturais[i]) })),
    ].sort((a, b) => a.top - b.top || (a.marca === b.marca ? 0 : a.marca ? -1 : 1));

    let deslocamento = 0;
    let fimAnterior = -Infinity;
    for (const item of itens) {
      let top = item.top + deslocamento;
      if (!item.marca && top < fimAnterior + GAP) {
        deslocamento += fimAnterior + GAP - top;
        top = fimAnterior + GAP;
      }
      item.el.style.top = `${top}px`;
      if (!item.marca) {
        item.el.style.height = `${item.altura}px`;
        fimAnterior = top + item.altura;
      }
    }

    linha.style.height = `${Math.max(+linha.dataset.altura + deslocamento, fimAnterior + GAP)}px`;

    // A fonte do Google chega depois do primeiro desenho e muda a altura do
    // texto — sem remedir, um cartão apertado voltaria a cortar. Uma vez só
    // por render (o dataset marca que já foi agendado).
    if (!linha.dataset.remedido) {
      linha.dataset.remedido = '1';
      document.fonts?.ready.then(() => { if (linha.isConnected) this.posicionarBlocos(area); });
    }
  },

  /** Cartões do dia selecionado e da semana dele (a partir do domingo). Uma consulta só.
   * O primeiro cartão acompanha o dia que o Daniel clicou na faixa — ele usa
   * isso para conferir o fechamento de um dia específico, não só o de hoje. */
  async carregarResumo(barbeiroId) {
    const area = $('#agenda-resumo');
    const ehHoje = this.dia === partesNoFuso(new Date()).ymd;
    const inicioDia = new Date(`${this.dia}T00:00:00${OFFSET}`);
    const fimDia = new Date(inicioDia.getTime() + 86400000);
    const inicioSemana = new Date(`${this.domingoDaSemana(this.dia)}T00:00:00${OFFSET}`);
    const fimSemana = new Date(inicioSemana.getTime() + 7 * 86400000);

    const { data, error } = await sb.from('agendamentos')
      .select('inicio, via_assinatura, valor_centavos, agendamento_servicos(preco_centavos, servicos(nome))')
      .eq('barbearia_id', BARBEARIA_ID)
      .eq('barbeiro_id', barbeiroId)
      .neq('status', 'cancelado')
      .gte('inicio', inicioSemana.toISOString())
      .lt('inicio', fimSemana.toISOString());

    if (error) { area.innerHTML = ''; return; }

    const doDia = data.filter((a) => {
      const t = new Date(a.inicio);
      return t >= inicioDia && t < fimDia;
    });
    const somar = (lista) => lista.reduce((s, a) => s + valorCobrado(a), 0);

    const [, mes, diaNum] = this.dia.split('-');
    const rotuloDia = ehHoje ? 'Hoje' : `${diaNum}/${mes}`;

    area.innerHTML = `
      <div class="agenda-resumo__cartao agenda-resumo__cartao--destaque">
        <span class="agenda-resumo__rotulo">${rotuloDia}</span>
        <span class="agenda-resumo__valor">${formatarPreco(somar(doDia))}</span>
        <span class="agenda-resumo__numero">${doDia.length}</span>
      </div>
      <div class="agenda-resumo__cartao">
        <span class="agenda-resumo__rotulo">Esta semana</span>
        <span class="agenda-resumo__valor">${formatarPreco(somar(data))}</span>
        <span class="agenda-resumo__numero">${data.length}</span>
      </div>`;
  },

  /** Timeline proporcional ao minuto real, não só à hora cheia — pediram
   * isso porque um corte às 11:40 aparecia colado no topo da faixa das 11h,
   * como se tivesse começado na hora certa, e o Daniel achava que o cliente
   * tinha marcado 14:00 em vez de 14:30 só de bater o olho na posição.
   * Cada bloco fica posicionado (top) e dimensionado (height) pelo horário
   * real: começa mais pra baixo dentro da faixa da hora se começa mais tarde
   * nela, e cruza pra faixa seguinte se invade ela — sem precisar mais do
   * aviso "Ocupado até", a própria régua já mostra isso. */
  montarLinhaDoTempo(agendamentos, horario, bloqueios = [], almoco = null) {
    const aberto = horario && !horario.fechado && horario.abre && horario.fecha;
    if (!aberto && !agendamentos.length) {
      return '<p class="app-aviso-passo">O barbeiro não atende neste dia.</p>';
    }

    let abre = aberto ? new Date(`${this.dia}T${horario.abre}${OFFSET}`).getTime() : Infinity;
    let fecha = aberto ? new Date(`${this.dia}T${horario.fecha}${OFFSET}`).getTime() : -Infinity;
    // Agendamento fora do expediente do dia (ex.: marcado às 8h num horário especial que
    // o Daniel removeu depois, ou num dia que voltou a ser fechado) continua na tela:
    // a linha do tempo cresce pra cobri-lo em vez de escondê-lo.
    for (const a of agendamentos) {
      const horaCheia = Math.floor((new Date(a.inicio).getTime() - 3 * 3600000) / 3600000) * 3600000 + 3 * 3600000;
      abre = Math.min(abre, horaCheia);
      fecha = Math.max(fecha, new Date(a.fim).getTime());
    }
    // Atendimentos, horários fechados e o almoço dividem a mesma linha do tempo, na ordem do relógio.
    const eventos = [
      ...agendamentos.map((a) => ({ agendamento: a, inicio: new Date(a.inicio).getTime(), fim: new Date(a.fim).getTime() })),
      ...bloqueios.map((b) => ({ bloqueio: b, inicio: new Date(b.inicio).getTime(), fim: new Date(b.fim).getTime() })),
      ...(almoco ? [{ almoco: true, inicio: almoco.inicio, fim: almoco.fim }] : []),
    ].sort((x, y) => x.inicio - y.inicio);

    // ponytail: escala fixa (6px por minuto) — mais compacta que a primeira
    // tentativa (10px/min) porque um dia inteiro naquela escala passava de
    // 6000px, e páginas tão altas com vários cartões position:absolute
    // pesavam demais pro Safari do iPhone rolar por toque. Serviço curto
    // (barba/pezinho, 10-15min) pode encostar visualmente no cartão
    // seguinte ou cortar o rodapé; se incomodar na prática, a saída é um
    // cartão compacto só pros bem curtos.
    const PX_POR_MIN = 6;
    const pxPorMs = PX_POR_MIN / 60000;
    const topoPx = (ms) => Math.round((ms - abre) * pxPorMs);

    // Fuso da barbearia é fixo (-03:00, Brasil não tem mais horário de verão — ver supabase.js),
    // então "hora cheia local" dá pra calcular só deslocando o epoch, sem Intl por linha.
    const TRES_HORAS_MS = 3 * 3600000;
    const horaCheiaLocal = (ms) => Math.floor((ms - TRES_HORAS_MS) / 3600000);
    const horaParaMs = (h) => h * 3600000 + TRES_HORAS_MS;

    const primeiraHora = horaCheiaLocal(abre);
    const ultimaHora = horaCheiaLocal(fecha - 1); // fecha é exclusivo: -1ms evita uma marca a mais quando fecha cai certinho na hora cheia
    const marcas = [];
    for (let h = primeiraHora; h <= ultimaHora + 1; h++) {
      const ms = horaParaMs(h);
      if (ms < abre || ms > fecha) continue;
      marcas.push(`<div class="linha-tempo__marca" data-top="${topoPx(ms)}"><span class="linha-tempo__hora">${formatarHora(new Date(ms).toISOString())}</span></div>`);
    }

    const blocos = eventos.map((ev) => {
      const posicao = { top: topoPx(ev.inicio), altura: Math.max(1, topoPx(ev.fim) - topoPx(ev.inicio)) };
      return ev.bloqueio ? this.blocoFechado(ev.bloqueio, posicao)
        : ev.almoco ? this.blocoAlmoco(ev.inicio, ev.fim, posicao)
        : this.blocoAgendamento(ev.agendamento, posicao);
    });

    // Posições vão em data-* e são aplicadas por posicionarBlocos() depois de
    // inserir no DOM: o CSP do site barra style="" inline (ver _headers), e no
    // Cloudflare — que aplica esse CSP, diferente da Vercel — todo top/height
    // inline era descartado, empilhando os cartões no mesmo ponto.
    return `<div class="linha-tempo" data-altura="${topoPx(fecha)}">${marcas.join('')}${blocos.join('')}</div>`;
  },

  /** Card do almoço — mesmo visual de "Horário fechado", sem botão de reabrir
   * (o horário vem da configuração do barbeiro, edita-se na aba Barbeiros). */
  blocoAlmoco(inicioMs, fimMs, posicao) {
    return `
    <article class="bloco-fechado linha-tempo__bloco" data-top="${posicao.top}" data-altura="${posicao.altura}">
      <div class="bloco-fechado__topo">
        <span class="bloco-agendamento__hora">${formatarHora(new Date(inicioMs).toISOString())} – ${formatarHora(new Date(fimMs).toISOString())}</span>
      </div>
      <strong class="bloco-fechado__titulo">🍽 Almoço</strong>
    </article>`;
  },

  /** Faixa listrada de "Horário fechado" — o que o cadeado cria. */
  blocoFechado(b, posicao) {
    return `
    <article class="bloco-fechado linha-tempo__bloco" data-bloqueio="${b.id}" data-top="${posicao.top}" data-altura="${posicao.altura}">
      <div class="bloco-fechado__topo">
        <span class="bloco-agendamento__hora">${formatarHora(b.inicio)} – ${formatarHora(b.fim)}</span>
        <button class="acao-apagar acao-reabrir" type="button" aria-label="Reabrir este horário" title="Reabrir este horário">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6"/><path d="M10 11v6M14 11v6"/></svg>
        </button>
      </div>
      <strong class="bloco-fechado__titulo">Horário fechado</strong>
      ${b.motivo ? `<span class="bloco-fechado__motivo">${escaparHtml(b.motivo)}</span>` : ''}
    </article>`;
  },

  blocoAgendamento(a, posicao) {
    const podeAgir = a.status === 'confirmado';
    // Assinatura fica fora do apagar: remover a linha devolveria a cota do mês.
    const podeApagar = (a.status === 'cancelado' || a.status === 'concluido') && !a.via_assinatura;
    const serv = servicosResumo(a);
    // Visitante não tem perfil — nome e telefone vêm da própria linha.
    const cliente = a.perfis?.nome || a.cliente_nome || 'Cliente';
    const celular = a.perfis?.celular || a.cliente_celular || 'sem celular';
    const semConta = !a.perfis && a.cliente_nome ? ' · <em>sem cadastro</em>' : '';
    const diaAgendamento = partesNoFuso(new Date(a.inicio)).ymd;
    const diaLabel = diaAgendamento === partesNoFuso(new Date()).ymd
      ? 'hoje'
      : diaAgendamento === partesNoFuso(new Date(Date.now() + 86400000)).ymd
        ? 'amanhã'
        : new Date(a.inicio).toLocaleDateString('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit' });
    const msgWhats = `*Agendamento realizado com sucesso pelo estabelecimento!*\n\nOlá ${cliente}, tudo bem?\n\nSeu horário *${diaLabel} às ${formatarHora(a.inicio)}* está confirmado!\n\nEm caso de dúvidas, responda a essa mensagem!`;
    // Valor cobrado de fato: o que o barbeiro editou, ou a soma dos serviços.
    const centavos = valorCobrado(a);
    const editado = a.valor_centavos !== null && a.valor_centavos !== undefined;
    const assinaturaId = a.via_assinatura && this.pagamentos?.assinaturaDe.get(a.cliente_id);
    const pago = assinaturaId && this.pagamentos.pagos.has(assinaturaId);
    const botaoPago = assinaturaId
      ? `<button class="botao-pago${pago ? ' botao-pago--ok' : ''}" type="button" data-assinatura="${assinaturaId}" data-mes="${this.pagamentos.mes}" data-pago="${pago}"
           title="${pago ? 'Mensalidade paga — toque para desmarcar' : `Marcar a mensalidade de ${nomeDoMes(this.pagamentos.mes)} como paga`}">
           ${pago ? '✓ Mensalidade paga' : 'Marcar pago'}
         </button>`
      : '';
    const blocoValor = a.via_assinatura
      ? `<span class="valor-plano"><span class="valor-display">incluso no plano</span>${botaoPago}</span>`
      : `<span class="valor-editar" data-centavos="${centavos}">
           <span class="valor-display">${formatarPreco(centavos)}</span>
           ${editado ? '<span class="valor-marca" title="Valor editado pelo barbeiro">editado</span>' : ''}
           <button class="valor-btn" type="button" title="Editar valor ou marcar como falta" aria-label="Editar valor">✏</button>
         </span>`;

    return `
    <article class="bloco-agendamento vidro linha-tempo__bloco" data-id="${a.id}" data-valor="${centavos}" data-via-assinatura="${a.via_assinatura}" data-inicio="${a.inicio}" data-fim="${a.fim}" data-top="${posicao.top}" data-altura="${posicao.altura}">
      <div class="bloco-agendamento__topo">
        <span class="bloco-agendamento__hora">
          ${formatarHora(a.inicio)} – ${formatarHora(a.fim)}
          ${podeAgir ? `<button class="hora-btn acao-duracao" type="button" data-min="${Math.round((new Date(a.fim) - new Date(a.inicio)) / 60000)}" title="Ajustar o tempo deste atendimento" aria-label="Ajustar tempo">⏱</button>` : ''}
        </span>
        <span class="etiqueta-status etiqueta-status--${a.status}">${ROTULO_STATUS[a.status] || a.status}</span>
      </div>
      <div class="bloco-agendamento__corpo">
        <strong>${a.via_assinatura ? '<span class="cartao-agendamento__coroa" title="Pelo plano mensal">♛</span> ' : ''}<button class="nome-cliente" type="button" data-cliente-id="${a.cliente_id || ''}" data-celular="${escaparHtml(a.perfis?.celular || a.cliente_celular || '')}" data-nome="${escaparHtml(cliente)}" title="Ver o histórico deste cliente">${escaparHtml(cliente)}</button></strong>
        <span>${escaparHtml(serv.nomes)} · ${escaparHtml(celular)}${celular !== 'sem celular' ? ` <a class="link-whatsapp" href="https://wa.me/55${celular.replace(/\D/g, '')}?text=${encodeURIComponent(msgWhats)}" target="_blank" rel="noopener" title="Chamar no WhatsApp">📲</a>` : ''}${semConta}</span>
      </div>
      <div class="bloco-agendamento__rodape">
        ${blocoValor}
        <div class="cartao-agendamento__acoes">
          ${podeAgir ? `<button class="botao botao--fantasma botao--pequeno acao-cancelar" type="button">Cancelar</button>` : ''}
          ${podeApagar ? `<button class="acao-apagar" type="button" aria-label="Apagar agendamento" title="Apagar do histórico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6"/><path d="M10 11v6M14 11v6"/></svg></button>` : ''}
        </div>
      </div>
    </article>`;
  },

  /** Liga os cliques dos blocos recém-renderizados: editar valor, cancelar, apagar */
  ligarAcoes(area) {
    // Nome do cliente → histórico dele (serviço e quando)
    $$('.nome-cliente', area).forEach((b) => {
      b.addEventListener('click', () => abrirHistoricoCliente({
        clienteId: b.dataset.clienteId, celular: b.dataset.celular, nome: b.dataset.nome,
      }));
    });

    // Editar valor: clica no ícone ✏ e edita no modal do site
    $$('.valor-btn', area).forEach((b) => {
      b.addEventListener('click', async () => {
        const span = b.closest('.valor-editar');
        const cartao = b.closest('.bloco-agendamento');
        const centavos = await pedirValor(parseInt(span.dataset.centavos));
        if (centavos === null) return; // voltou/fechou

        // Zerar o valor é como o barbeiro marca falta: some do faturamento.
        const status = centavos === 0 ? 'falta' : 'confirmado';
        const { error } = await sb
          .from('agendamentos')
          .update({ valor_centavos: centavos, status })
          .eq('id', cartao.dataset.id);
        if (error) return feedback('Não foi possível salvar o valor. Tente novamente.', 'erro');

        feedback(centavos === 0
          ? 'Marcado como falta — fora do faturamento.'
          : `Valor atualizado para ${formatarPreco(centavos)}.`);
        this.carregar();
        Relatorios.carregar(); // faturamento acompanha o valor editado
      });
    });

    $$('.botao-pago', area).forEach((b) => {
      b.addEventListener('click', async () => {
        if (await alternarPagamento(b.dataset.assinatura, b.dataset.mes, b.dataset.pago === 'true')) aposPagamento();
      });
    });

    // Reabrir um horário que o cadeado fechou
    $$('.acao-reabrir', area).forEach((b) => {
      b.addEventListener('click', async () => {
        const id = b.closest('[data-bloqueio]').dataset.bloqueio;
        const ok = await confirmar({
          titulo: 'Reabrir este horário?',
          texto: 'Ele volta a aparecer como livre para os clientes agendarem.',
          confirmarLabel: 'Sim, reabrir',
        });
        if (!ok) return;
        const { error } = await sb.from('bloqueios').delete().eq('id', id);
        if (error) return feedback('Não foi possível reabrir.', 'erro');
        feedback('Horário reaberto.');
        this.carregar();
      });
    });

    // Ajustar o tempo do atendimento: o Daniel conhece o cliente e sabe que
    // vai levar menos (ou mais) que o padrão do serviço. Muda só o fim, então
    // o horário que o cliente reservou continua valendo e a agenda reabre o
    // espaço que sobrar para encaixar outra pessoa.
    $$('.acao-duracao', area).forEach((b) => {
      b.addEventListener('click', async () => {
        const cartao = b.closest('.bloco-agendamento');
        const minutos = await pedirDuracao(parseInt(b.dataset.min, 10));
        if (minutos === null) return;

        const inicio = new Date(cartao.dataset.inicio);
        const fim = new Date(inicio.getTime() + minutos * 60000);

        // Não deixa passar por cima do próximo atendimento do dia.
        const conflito = $$('.bloco-agendamento', area).some((outro) => {
          if (outro === cartao) return false;
          const oIni = new Date(outro.dataset.inicio);
          const oFim = new Date(outro.dataset.fim);
          return inicio < oFim && fim > oIni;
        });
        if (conflito) return feedback('Esse tempo passa por cima do próximo atendimento.', 'erro');

        const { error } = await sb.from('agendamentos').update({ fim: fim.toISOString() }).eq('id', cartao.dataset.id);
        if (error) return feedback('Não foi possível salvar o tempo. Tente novamente.', 'erro');
        feedback(`Tempo ajustado para ${minutos} min.`);
        this.carregar();
      });
    });

    // Ações de cancelar
    const mudarStatus = async (cartao, status) => {
      const { error: erro } = await sb
        .from('agendamentos')
        .update({ status })
        .eq('id', cartao.dataset.id);
      if (erro) return feedback('Não foi possível atualizar. Tente novamente.', 'erro');
      feedback({
        cancelado: 'Agendamento cancelado.',
        falta: 'Marcado como falta.',
      }[status]);
      this.carregar();
    };
    $$('.acao-cancelar', area).forEach((b) =>
      b.addEventListener('click', async () => {
        const ok = await confirmar({
          titulo: 'Cancelar agendamento?',
          texto: 'O horário do cliente será liberado. Esta ação não pode ser desfeita.',
          confirmarLabel: 'Sim, cancelar',
        });
        if (ok) mudarStatus(b.closest('.bloco-agendamento'), 'cancelado');
      }));

    // Apagar um agendamento finalizado (cancelado/concluído)
    $$('.acao-apagar', area).forEach((b) =>
      b.addEventListener('click', async () => {
        const ok = await confirmar({
          titulo: 'Apagar agendamento?',
          texto: 'O registro será removido do histórico permanentemente.',
          confirmarLabel: 'Sim, apagar',
        });
        if (!ok) return;
        const { error: erro } = await sb
          .from('agendamentos')
          .delete()
          .eq('id', b.closest('.bloco-agendamento').dataset.id);
        if (erro) return feedback('Não foi possível apagar. Tente novamente.', 'erro');
        feedback('Agendamento apagado.');
        this.carregar();
      }));
  },

  /** Apaga de uma vez todos os agendamentos cancelados/concluídos */
  async limparFinalizados() {
    const ok = await confirmar({
      titulo: 'Limpar finalizados?',
      texto: 'Todos os agendamentos cancelados e concluídos serão apagados permanentemente.',
      confirmarLabel: 'Sim, apagar todos',
    });
    if (!ok) return;
    // 'falta' de fora de propósito: apagar devolveria a cota da assinatura,
    // e é justamente a falta que o regulamento manda cobrar.
    const { data, error } = await sb
      .from('agendamentos')
      .delete()
      .eq('barbearia_id', BARBEARIA_ID)
      .eq('via_assinatura', false)
      .in('status', ['cancelado', 'concluido'])
      .select('id');
    if (error) return feedback('Não foi possível limpar. Tente novamente.', 'erro');
    feedback(data?.length ? `${data.length} agendamento(s) apagado(s).` : 'Nada para apagar.');
    this.carregar();
  },
};

/* ============================================================
   SERVIÇOS E PREÇOS
============================================================ */
const Servicos = {
  init() {
    $('#form-novo-servico').addEventListener('submit', (e) => this.adicionar(e));
  },

  async carregar() {
    const area = $('#lista-servicos-admin');
    // Planos ficam fora daqui: neles "Preço (R$)" é o valor por atendimento,
    // não a mensalidade, e editar isso no formulário genérico confunde.
    // Eles são gerenciados na aba Assinantes.
    const { data, error } = await sb
      .from('servicos')
      .select('*')
      .eq('barbearia_id', BARBEARIA_ID)
      .eq('assinatura', false)
      .order('ordem', { ascending: true, nullsFirst: false }); // mesma ordem que o cliente vê; sem ordem definida vai pro fim

    if (error) {
      area.innerHTML = '<p class="app-erro">Erro ao carregar serviços.</p>';
      return;
    }

    area.innerHTML = data
      .map(
        (s) => `
      <form class="linha-servico vidro ${s.ativo ? '' : 'linha-servico--inativo'}" data-id="${s.id}">
        <div class="formulario__campo">
          <label>Nome
            <input type="text" name="nome" value="${escaparHtml(s.nome)}" required>
          </label>
        </div>
        <div class="formulario__campo">
          <label>Descrição
            <input type="text" name="descricao" value="${escaparHtml(s.descricao || '')}">
          </label>
        </div>
        <div class="linha-servico__numeros">
          <div class="formulario__campo">
            <label>Preço (R$)
              <input type="number" name="preco" min="0" step="0.01" value="${(s.preco_centavos / 100).toFixed(2)}" required>
            </label>
          </div>
          <div class="formulario__campo">
            <label>Duração (min)
              <input type="number" name="duracao" min="10" max="240" step="5" value="${s.duracao_min}" required>
            </label>
          </div>
        </div>
        <div class="linha-servico__acoes">
          <label class="alternador">
            <input type="checkbox" name="ativo" ${s.ativo ? 'checked' : ''}>
            <span>Ativo</span>
          </label>
          <button class="botao botao--primario botao--pequeno" type="submit">Salvar</button>
          <button class="acao-apagar acao-remover-servico" type="button" aria-label="Remover serviço" title="Remover serviço"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6"/><path d="M10 11v6M14 11v6"/></svg></button>
        </div>
      </form>`
      )
      .join('');

    $$('.linha-servico', area).forEach((form) => {
      form.addEventListener('submit', (e) => this.salvar(e, form));
    });
    $$('.acao-remover-servico', area).forEach((botao) =>
      botao.addEventListener('click', () => this.remover(botao.closest('.linha-servico'))));
  },

  async salvar(evento, form) {
    evento.preventDefault();
    const { error } = await sb
      .from('servicos')
      .update({
        nome: form.nome.value.trim(),
        descricao: form.descricao.value.trim(),
        preco_centavos: Math.round(parseFloat(form.preco.value) * 100),
        duracao_min: parseInt(form.duracao.value, 10),
        ativo: form.ativo.checked,
      })
      .eq('id', form.dataset.id);

    if (error) return feedback('Não foi possível salvar. Confira os valores.', 'erro');
    feedback('Serviço atualizado.');
    this.carregar();
  },

  async adicionar(evento) {
    evento.preventDefault();
    const { error } = await sb.from('servicos').insert({
      nome: $('#novo-nome').value.trim(),
      descricao: $('#novo-descricao').value.trim(),
      preco_centavos: Math.round(parseFloat($('#novo-preco').value) * 100),
      duracao_min: parseInt($('#novo-duracao').value, 10),
      barbearia_id: BARBEARIA_ID,
    });

    if (error) return feedback('Não foi possível adicionar. Confira os valores.', 'erro');
    evento.target.reset();
    feedback('Serviço adicionado.');
    this.carregar();
  },

  async remover(linha) {
    const nome = linha.nome.value.trim() || 'este serviço';
    const ok = await confirmar({
      titulo: 'Remover serviço?',
      texto: `${nome} será removido. Serviços com agendamentos não podem ser removidos — desative-o em vez de remover, se preferir mantê-lo no histórico.`,
      confirmarLabel: 'Sim, remover',
    });
    if (!ok) return;

    const { error } = await sb.from('servicos').delete().eq('id', linha.dataset.id);
    if (error) {
      // 23503 = chave estrangeira: existem agendamentos com este serviço
      const temAgenda = error.code === '23503';
      return feedback(
        temAgenda
          ? 'Este serviço tem agendamentos vinculados. Desative-o em vez de remover.'
          : 'Não foi possível remover o serviço.',
        'erro'
      );
    }
    feedback('Serviço removido.');
    this.carregar();
  },
};

/* ============================================================
   ASSINANTES (planos mensais)
   ------------------------------------------------------------
   O vínculo é por e-mail, não por conta: o barbeiro cadastra antes
   mesmo de a pessoa ter conta. Quem faz a ligação e-mail -> conta é
   assinantes_admin(), porque `perfis` não guarda e-mail.
============================================================ */
const Assinantes = {
  planos: [],

  init() {
    $('#form-novo-assinante').addEventListener('submit', (e) => this.adicionar(e));
  },

  async carregar() {
    const area = $('#lista-assinantes');

    // Botão "pago" só a partir de out/2026 — em setembro a mensalidade ainda
    // entra sozinha no faturamento, marcar não mudaria nada e só confundiria.
    const mes = mesDoDia(partesNoFuso(new Date()).ymd);
    const comPagamento = mes >= INICIO_MENSALIDADE_PAGA;

    const [planos, assinantes, pagos] = await Promise.all([
      // Pezinho é bônus automático de quem já tem plano de corte, não algo
      // que se atribui direto — por isso fica fora deste dropdown.
      sb.from('servicos').select('id, nome, descricao, preco_centavos, duracao_min')
        .eq('barbearia_id', BARBEARIA_ID).eq('assinatura', true).eq('ativo', true)
        .eq('categoria_assinatura', 'corte').order('preco_centavos'),
      sb.rpc('assinantes_admin', { p_barbearia: BARBEARIA_ID }),
      comPagamento
        ? sb.from('pagamentos_assinatura').select('assinatura_id').eq('barbearia_id', BARBEARIA_ID).eq('mes', mes)
        : Promise.resolve({ data: [] }),
    ]);

    if (planos.error || assinantes.error || pagos.error) {
      area.innerHTML = '<p class="app-erro">Erro ao carregar os assinantes.</p>';
      return;
    }

    this.planos = planos.data || [];
    $('#assinante-plano').innerHTML = this.planos
      .map((p) => `<option value="${p.id}">${escaparHtml(p.nome)}</option>`)
      .join('');

    $('#lista-planos-duracao').innerHTML = this.planos
      .map((p) => `
        <form class="linha-servico vidro" data-id="${p.id}">
          <div class="formulario__campo"><label>${escaparHtml(p.nome)}</label></div>
          <div class="formulario__campo">
            <label>Duração do atendimento (min)
              <input type="number" name="duracao" min="10" max="240" step="5" value="${p.duracao_min}" required>
            </label>
          </div>
          <button class="botao botao--primario botao--pequeno" type="submit">Salvar</button>
        </form>`)
      .join('');
    $$('#lista-planos-duracao form', document).forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const { error } = await sb.from('servicos')
          .update({ duracao_min: parseInt(form.duracao.value, 10) })
          .eq('id', form.dataset.id);
        if (error) return feedback('Não foi possível salvar.', 'erro');
        feedback('Duração atualizada.');
      });
    });

    const lista = assinantes.data || [];
    if (!lista.length) {
      area.innerHTML = '<p class="app-aviso-passo">Nenhum assinante cadastrado ainda.</p>';
      return;
    }

    const pagosSet = new Set((pagos.data || []).map((p) => p.assinatura_id));

    area.innerHTML = lista
      .map((a) => {
        const restantes = Math.max(0, 4 - a.usados_mes);
        const pago = pagosSet.has(a.id);
        return `
        <article class="cartao-agendamento vidro" data-id="${a.id}">
          <div class="cartao-agendamento__info">
            <strong>${escaparHtml(a.nome || a.email)}</strong>
            <span>${escaparHtml(a.plano)} · ${escaparHtml(a.email)}</span>
            <small class="cartao-agendamento__nota">
              ${a.tem_conta
                ? `Usou ${a.usados_mes} de 4 este mês · restam ${restantes}`
                : 'Ainda não criou a conta — o plano vale assim que ela entrar com esse e-mail.'}
            </small>
            <small class="cartao-agendamento__nota">
              Corte deste cliente:
              <button class="link-sutil link-sutil--inline acao-duracao-assinante" type="button"
                      data-min="${a.duracao_min ?? a.duracao_padrao}">
                ${a.duracao_min ? `${a.duracao_min} min` : `${a.duracao_padrao} min (padrão)`}
              </button>
            </small>
          </div>
          <div class="cartao-agendamento__acoes">
            <span class="etiqueta-status ${a.tem_conta ? 'etiqueta-status--concluido' : 'etiqueta-status--cancelado'}">
              ${a.tem_conta ? 'Ativo' : 'Sem conta'}
            </span>
            ${comPagamento ? `
            <button class="botao-pago${pago ? ' botao-pago--ok' : ''}" type="button" data-assinatura="${a.id}" data-mes="${mes}" data-pago="${pago}">
              ${pago ? `✓ Pago · ${nomeDoMes(mes)}` : `Marcar pago · ${nomeDoMes(mes)}`}
            </button>` : ''}
            <button class="botao botao--perigo botao--pequeno acao-remover-assinante" type="button">Remover</button>
          </div>
        </article>`;
      })
      .join('');

    $$('.acao-remover-assinante', area).forEach((botao) =>
      botao.addEventListener('click', () => this.remover(botao.closest('[data-id]'))));

    $$('.botao-pago', area).forEach((b) => {
      b.addEventListener('click', async () => {
        if (await alternarPagamento(b.dataset.assinatura, b.dataset.mes, b.dataset.pago === 'true')) aposPagamento();
      });
    });

    // Tempo de corte combinado com esse cliente: vale sempre que ele agendar
    // pelo plano, sem o Daniel precisar ajustar depois. Não afeta o pezinho.
    $$('.acao-duracao-assinante', area).forEach((botao) => {
      botao.addEventListener('click', async () => {
        const cartao = botao.closest('[data-id]');
        const minutos = await pedirDuracao(parseInt(botao.dataset.min, 10), {
          titulo: 'Tempo de corte deste cliente',
          texto: 'Sempre que ele agendar pelo plano, o horário já reserva esse tempo. Vale só para o corte — o pezinho mantém o tempo padrão.',
        });
        if (minutos === null) return;
        const { error } = await sb.from('assinaturas')
          .update({ duracao_min: minutos })
          .eq('id', cartao.dataset.id);
        if (error) return feedback('Não foi possível salvar o tempo.', 'erro');
        feedback(`Corte deste cliente ajustado para ${minutos} min.`);
        this.carregar();
      });
    });
  },

  async adicionar(evento) {
    evento.preventDefault();
    const email = $('#assinante-email').value.trim().toLowerCase();
    const servicoId = $('#assinante-plano').value;

    if (!email || !servicoId) return feedback('Informe o e-mail e escolha o plano.', 'erro');

    const { error } = await sb.from('assinaturas').insert({
      email,
      servico_id: servicoId,
      barbearia_id: BARBEARIA_ID,
    });

    if (error) {
      // 23505 = esse e-mail já tem ESSE plano especificamente (pode ter outros diferentes)
      return feedback(
        error.code === '23505'
          ? 'Esse e-mail já tem esse plano.'
          : 'Não foi possível adicionar. Tente novamente.',
        'erro'
      );
    }
    feedback('Assinante adicionado.');
    evento.target.reset();
    this.carregar();
  },

  async remover(cartao) {
    const ok = await confirmar({
      titulo: 'Remover assinante?',
      texto: 'Ele perde o acesso ao plano na próxima vez que abrir o site. Os agendamentos já feitos continuam na agenda.',
      confirmarLabel: 'Sim, remover',
    });
    if (!ok) return;

    const { error } = await sb.from('assinaturas').delete().eq('id', cartao.dataset.id);
    if (error) return feedback('Não foi possível remover. Tente novamente.', 'erro');
    feedback('Assinante removido.');
    this.carregar();
  },
};

/* ============================================================
   BARBEIROS (equipe)
============================================================ */

/** Sobe a foto pro Storage (bucket "barbeiro-fotos", 1 arquivo por barbeiro — upsert
 * sobrescreve) e grava a URL pública em barbeiros.foto_url. Devolve o erro, ou null. */
async function subirFotoBarbeiro(barbeiroId, arquivo) {
  const ext = (arquivo.name.split('.').pop() || 'jpg').toLowerCase();
  const caminho = `${BARBEARIA_ID}/${barbeiroId}.${ext}`;
  const { error: erroUpload } = await sb.storage.from('barbeiro-fotos').upload(caminho, arquivo, { upsert: true });
  if (erroUpload) return erroUpload;

  const { data } = sb.storage.from('barbeiro-fotos').getPublicUrl(caminho);
  // ?v= força o navegador a buscar de novo — sem isto, trocar a foto de um barbeiro que
  // já tinha uma (mesmo caminho) continuaria mostrando a antiga, cacheada.
  const fotoUrl = `${data.publicUrl}?v=${Date.now()}`;
  const { error: erroSalvar } = await sb.from('barbeiros').update({ foto_url: fotoUrl }).eq('id', barbeiroId);
  return erroSalvar || null;
}

/** Liga um <label class="foto-barbeiro"> (com <input type="file"> dentro) a clique
 * (nativo, via <label for>) e arrastar-e-soltar. Chama onEscolher(arquivo) e já mostra
 * a prévia — quem chama decide o que fazer com o arquivo (subir na hora, ou guardar). */
function ligarFotoBarbeiro(label, onEscolher) {
  const input = $('input[type="file"]', label);
  const escolher = (arquivo) => {
    if (!arquivo || !arquivo.type.startsWith('image/')) return;
    label.style.backgroundImage = `url(${URL.createObjectURL(arquivo)})`;
    label.classList.add('foto-barbeiro--preenchida');
    onEscolher(arquivo);
  };
  input.addEventListener('change', () => escolher(input.files[0]));
  label.addEventListener('dragover', (e) => { e.preventDefault(); label.classList.add('foto-barbeiro--sobre'); });
  label.addEventListener('dragleave', () => label.classList.remove('foto-barbeiro--sobre'));
  label.addEventListener('drop', (e) => {
    e.preventDefault();
    label.classList.remove('foto-barbeiro--sobre');
    escolher(e.dataTransfer.files[0]);
  });
}

const Barbeiros = {
  novaFoto: null, // arquivo escolhido no formulário de novo barbeiro, sobe só depois do insert (precisa do id)

  init() {
    $('#form-novo-barbeiro').addEventListener('submit', (e) => this.adicionar(e));
    ligarFotoBarbeiro($('#novo-barbeiro-foto'), (arquivo) => { this.novaFoto = arquivo; });
  },

  async carregar() {
    const area = $('#lista-barbeiros-admin');
    const [{ data, error }, { data: equipe }] = await Promise.all([
      sb.from('barbeiros').select('*').eq('barbearia_id', BARBEARIA_ID).order('criado_em'),
      sb.from('equipe').select('barbeiro_id, comissao_pct'),
    ]);
    // Só barbeiro funcionário tem comissão — o dono não tem linha em equipe.
    const comissaoDe = new Map((equipe || []).map((e) => [e.barbeiro_id, Number(e.comissao_pct)]));

    if (error) {
      area.innerHTML = '<p class="app-erro">Erro ao carregar barbeiros.</p>';
      return;
    }

    if (!data.length) {
      area.innerHTML = '<p class="app-aviso-passo">Nenhum barbeiro cadastrado. Adicione o primeiro abaixo.</p>';
    } else {
      area.innerHTML = data
        .map(
          (b) => `
        <form class="linha-servico vidro" data-id="${b.id}">
          <label class="foto-barbeiro${b.foto_url ? ' foto-barbeiro--preenchida' : ''}" tabindex="0">
            <input type="file" accept="image/*" hidden>
            <svg class="foto-barbeiro__icone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.5-7 8-7s8 3 8 7"/></svg>
          </label>
          <div class="formulario__campo">
            <label>Nome do barbeiro
              <input type="text" name="nome" value="${escaparHtml(b.nome)}" maxlength="80" required>
            </label>
          </div>
          ${comissaoDe.has(b.id) ? `
          <div class="formulario__campo">
            <label>Comissão (%)
              <input type="number" name="comissao" value="${comissaoDe.get(b.id)}" min="0" max="100" step="0.5" inputmode="decimal" required>
            </label>
          </div>` : ''}
          <div class="linha-servico__acoes">
            <button class="botao botao--primario botao--pequeno" type="submit">Salvar</button>
            <button class="botao botao--perigo botao--pequeno acao-remover-barbeiro" type="button">Remover</button>
          </div>
        </form>`
        )
        .join('');

      $$('form.linha-servico', area).forEach((form) => {
        form.addEventListener('submit', (e) => this.salvar(e, form));
        const b = data.find((x) => x.id === form.dataset.id);
        const fotoLabel = $('.foto-barbeiro', form);
        // O CSP do site barra style="" inline — via JS (CSSOM) passa pela mesma política.
        if (b?.foto_url) fotoLabel.style.backgroundImage = `url('${b.foto_url}')`;
        ligarFotoBarbeiro(fotoLabel, async (arquivo) => {
          const erro = await subirFotoBarbeiro(form.dataset.id, arquivo);
          feedback(erro ? 'Não foi possível salvar a foto.' : 'Foto atualizada.', erro ? 'erro' : 'info');
        });
      });
      $$('.acao-remover-barbeiro', area).forEach((botao) =>
        botao.addEventListener('click', () => this.remover(botao.closest('[data-id]'))));
    }

    // Os seletores das abas Agenda, Horários, Relatórios e Ausências refletem a lista atual
    Agenda.popularSeletor(data);
    Horarios.popularSeletor(data);
    HorariosEspeciais.popularSeletor(data);
    Relatorios.popularSeletor(data);
    Ausencias.popularSeletor(data);
  },

  async adicionar(evento) {
    evento.preventDefault();
    const nome = $('#novo-barbeiro-nome').value.trim();
    if (nome.length < 2) return feedback('Informe o nome do barbeiro.', 'erro');

    // A foto só pode subir depois do insert — o caminho no Storage usa o id gerado pelo banco.
    const { data, error } = await sb.from('barbeiros').insert({ nome, barbearia_id: BARBEARIA_ID }).select().single();
    if (error) return feedback('Não foi possível adicionar o barbeiro.', 'erro');

    if (this.novaFoto) {
      const erroFoto = await subirFotoBarbeiro(data.id, this.novaFoto);
      if (erroFoto) feedback('Barbeiro adicionado, mas a foto não pôde ser salva — tente de novo na lista abaixo.', 'erro');
    }

    evento.target.reset();
    const foto = $('#novo-barbeiro-foto');
    foto.style.backgroundImage = '';
    foto.classList.remove('foto-barbeiro--preenchida');
    this.novaFoto = null;
    feedback('Barbeiro adicionado. Configure os horários dele na aba Horários.');
    this.carregar();
  },

  async salvar(evento, form) {
    evento.preventDefault();
    const nome = form.nome.value.trim();
    if (nome.length < 2) return feedback('Informe o nome do barbeiro.', 'erro');

    const campoComissao = form.elements.comissao;
    const comissao = campoComissao ? Number(campoComissao.value.replace(',', '.')) : null;
    if (campoComissao && !(Number.isFinite(comissao) && comissao >= 0 && comissao <= 100)) {
      return feedback('A comissão precisa ficar entre 0% e 100%.', 'erro');
    }

    const [{ error }, { error: erroComissao }] = await Promise.all([
      sb.from('barbeiros').update({ nome }).eq('id', form.dataset.id),
      campoComissao
        ? sb.from('equipe').update({ comissao_pct: comissao }).eq('barbeiro_id', form.dataset.id)
        : Promise.resolve({ error: null }),
    ]);
    if (error || erroComissao) return feedback('Não foi possível salvar. Tente novamente.', 'erro');

    feedback(campoComissao ? `Barbeiro atualizado · comissão de ${String(comissao).replace('.', ',')}%.` : 'Nome do barbeiro atualizado.');
    this.carregar();
    if (campoComissao) Relatorios.carregar(); // a comissão do relatório acompanha na hora
  },

  async remover(linha) {
    const nome = $('input[name="nome"]', linha)?.value.trim() || 'este barbeiro';
    const ok = await confirmar({
      titulo: 'Remover barbeiro?',
      texto: `${nome} e os horários dele serão removidos. Barbeiros com agendamentos não podem ser removidos.`,
      confirmarLabel: 'Sim, remover',
    });
    if (!ok) return;

    const { error } = await sb.from('barbeiros').delete().eq('id', linha.dataset.id);
    if (error) {
      // 23503 = chave estrangeira: existem agendamentos deste barbeiro
      const temAgenda = error.code === '23503';
      return feedback(
        temAgenda
          ? 'Este barbeiro tem agendamentos. Conclua ou apague os agendamentos dele antes de remover.'
          : 'Não foi possível remover o barbeiro.',
        'erro'
      );
    }
    feedback('Barbeiro removido.');
    this.carregar();
  },
};

/* ============================================================
   HORÁRIOS DE FUNCIONAMENTO (por barbeiro)
============================================================ */
const Horarios = {
  init() {
    $('#form-horarios').addEventListener('submit', (e) => this.salvar(e));
    $('#horarios-barbeiro').addEventListener('change', () => this.carregar());
    $('#limpar-almoco').addEventListener('click', () => {
      $('#almoco-inicio').value = '';
      $('#almoco-fim').value = '';
    });
  },

  /** Preenche o seletor de barbeiros; chamado por Barbeiros.carregar() */
  popularSeletor(barbeiros) {
    this.barbeiros = barbeiros || []; // guarda p/ ler o almoço do barbeiro escolhido
    const seletor = $('#horarios-barbeiro');
    const anterior = seletor.value;

    if (!barbeiros || !barbeiros.length) {
      seletor.innerHTML = '';
      $('#lista-horarios-admin').innerHTML = '<p class="app-aviso-passo">Cadastre um barbeiro na aba Barbeiros para definir horários.</p>';
      return;
    }

    seletor.innerHTML = barbeiros
      .map((b) => `<option value="${b.id}">${escaparHtml(b.nome)}</option>`)
      .join('');
    // Mantém a seleção anterior se o barbeiro ainda existir
    if (anterior && barbeiros.some((b) => b.id === anterior)) seletor.value = anterior;
    this.carregar();
  },

  async carregar() {
    const area = $('#lista-horarios-admin');
    const barbeiroId = $('#horarios-barbeiro').value;
    if (!barbeiroId) {
      area.innerHTML = '<p class="app-aviso-passo">Cadastre um barbeiro na aba Barbeiros para definir horários.</p>';
      return;
    }

    // almoço do barbeiro escolhido (vem do select('*') de Barbeiros.carregar)
    const barb = (this.barbeiros || []).find((b) => b.id === barbeiroId);
    $('#almoco-inicio').value = barb?.almoco_inicio ? barb.almoco_inicio.slice(0, 5) : '';
    $('#almoco-fim').value = barb?.almoco_fim ? barb.almoco_fim.slice(0, 5) : '';

    const { data, error } = await sb
      .from('horarios_funcionamento')
      .select('*')
      .eq('barbeiro_id', barbeiroId)
      .order('dia_semana');

    if (error) {
      area.innerHTML = '<p class="app-erro">Erro ao carregar horários.</p>';
      return;
    }

    area.innerHTML = data
      .map(
        (h) => `
      <div class="linha-horario vidro" data-dia="${h.dia_semana}">
        <span class="linha-horario__dia">${DIAS_SEMANA[h.dia_semana]}</span>
        <label class="alternador">
          <input type="checkbox" class="campo-fechado" ${h.fechado ? 'checked' : ''}>
          <span>Fechado</span>
        </label>
        <label class="linha-horario__hora">Abre
          <input type="time" class="campo-abre" value="${h.abre ? h.abre.slice(0, 5) : '09:00'}" ${h.fechado ? 'disabled' : ''}>
        </label>
        <label class="linha-horario__hora">Fecha
          <input type="time" class="campo-fecha" value="${h.fecha ? h.fecha.slice(0, 5) : '20:00'}" ${h.fechado ? 'disabled' : ''}>
        </label>
      </div>`
      )
      .join('');

    // "Fechado" desabilita os campos de hora do dia
    $$('.linha-horario', area).forEach((linha) => {
      $('.campo-fechado', linha).addEventListener('change', (e) => {
        $('.campo-abre', linha).disabled = e.target.checked;
        $('.campo-fecha', linha).disabled = e.target.checked;
      });
    });
  },

  async salvar(evento) {
    evento.preventDefault();
    const barbeiroId = $('#horarios-barbeiro').value;
    if (!barbeiroId) return feedback('Selecione um barbeiro.', 'erro');

    const botao = $('#botao-salvar-horarios');
    botao.classList.add('carregando');
    botao.disabled = true;

    let houveErro = false;

    for (const linha of $$('#lista-horarios-admin .linha-horario')) {
      const fechado = $('.campo-fechado', linha).checked;
      const abre = $('.campo-abre', linha).value;
      const fecha = $('.campo-fecha', linha).value;

      if (!fechado && (!abre || !fecha || abre >= fecha)) {
        feedback(`Horário inválido em ${DIAS_SEMANA[linha.dataset.dia]}: abertura deve ser antes do fechamento.`, 'erro');
        houveErro = true;
        break;
      }

      const { error } = await sb
        .from('horarios_funcionamento')
        .update({
          fechado,
          abre: fechado ? null : abre,
          fecha: fechado ? null : fecha,
        })
        .eq('barbeiro_id', barbeiroId)
        .eq('dia_semana', Number(linha.dataset.dia));

      if (error) {
        feedback(`Erro ao salvar ${DIAS_SEMANA[linha.dataset.dia]}.`, 'erro');
        houveErro = true;
        break;
      }
    }

    // Almoço (opcional): precisa de início E fim, com início antes do fim
    if (!houveErro) {
      const almIni = $('#almoco-inicio').value;
      const almFim = $('#almoco-fim').value;
      if ((almIni && !almFim) || (!almIni && almFim) || (almIni && almFim && almIni >= almFim)) {
        feedback('Almoço inválido: preencha início e fim, com o início antes do fim (ou deixe ambos vazios).', 'erro');
        houveErro = true;
      } else {
        const { error: eAlm } = await sb.from('barbeiros')
          .update({ almoco_inicio: almIni || null, almoco_fim: almFim || null })
          .eq('id', barbeiroId);
        if (eAlm) { feedback('Erro ao salvar o almoço.', 'erro'); houveErro = true; }
        else {
          const b = (this.barbeiros || []).find((x) => x.id === barbeiroId);
          if (b) { b.almoco_inicio = almIni || null; b.almoco_fim = almFim || null; }
        }
      }
    }

    botao.classList.remove('carregando');
    botao.disabled = false;
    if (!houveErro) feedback('Horários e almoço salvos com sucesso.');
  },
};

/* ============================================================
   HORÁRIO ESPECIAL POR PERÍODO (ex.: 20 a 31/12, das 8h às 20h)
   Troca o horário semanal só nas datas escolhidas; remover a linha volta
   tudo ao normal. O servidor lê isso em horario_do_dia() (ver o banco).
============================================================ */
const HorariosEspeciais = {
  barbeiros: [],

  init() {
    $('#form-horario-especial').addEventListener('submit', (e) => this.adicionar(e));
    // Escolheu a data inicial depois da final: a final acompanha (senão dá "data final antes da inicial")
    $('#especial-inicio').addEventListener('change', () => {
      if ($('#especial-fim').value < $('#especial-inicio').value) $('#especial-fim').value = $('#especial-inicio').value;
    });
  },

  popularSeletor(barbeiros) {
    this.barbeiros = barbeiros || [];
    $('#especial-barbeiro').innerHTML = '<option value="">Todos os barbeiros</option>'
      + this.barbeiros.map((b) => `<option value="${b.id}">${escaparHtml(b.nome)}</option>`).join('');
    this.padraoDatas();
    this.carregar();
  },

  /** Datas já preenchidas com hoje (no iPhone um campo de data vazio aparece como uma caixa em branco). */
  padraoDatas() {
    const hoje = partesNoFuso(new Date()).ymd;
    if (!$('#especial-inicio').value) $('#especial-inicio').value = hoje;
    if (!$('#especial-fim').value) $('#especial-fim').value = hoje;
  },

  dmy: (ymd) => ymd.split('-').reverse().join('/'),

  async carregar() {
    const area = $('#lista-especiais');
    const hoje = partesNoFuso(new Date()).ymd;
    const { data, error } = await sb.from('horarios_especiais').select('*')
      .eq('barbearia_id', BARBEARIA_ID).gte('data_fim', hoje).order('data_inicio');
    if (error) { area.innerHTML = '<p class="app-erro">Erro ao carregar os horários especiais.</p>'; return; }
    this.itens = data;
    if (!data.length) { area.innerHTML = '<p class="app-aviso-passo">Nenhum horário especial ativo ou agendado.</p>'; return; }

    area.innerHTML = data.map((e) => {
      const quem = e.barbeiro_id ? (this.barbeiros.find((b) => b.id === e.barbeiro_id)?.nome || 'Barbeiro') : 'Todos os barbeiros';
      const agora = e.data_inicio <= hoje ? ' · <strong>em vigor</strong>' : '';
      return `
      <article class="cartao-agendamento vidro" data-id="${e.id}">
        <div class="cartao-agendamento__info">
          <strong>${this.dmy(e.data_inicio)}${e.data_fim !== e.data_inicio ? ` a ${this.dmy(e.data_fim)}` : ''} · ${e.abre.slice(0, 5)} às ${e.fecha.slice(0, 5)}${agora}</strong>
          <span>${escaparHtml(quem)}${e.inclui_fechados ? ' · abre também nos dias fechados' : ''}</span>
        </div>
        <div class="cartao-agendamento__acoes">
          <button class="botao botao--fantasma botao--pequeno acao-remover-especial" type="button">Remover</button>
        </div>
      </article>`;
    }).join('');

    $$('.acao-remover-especial', area).forEach((btn) =>
      btn.addEventListener('click', () => this.remover(btn.closest('[data-id]').dataset.id)));
  },

  /** Agendamentos confirmados no período (do barbeiro, ou de todos) que `foraDe` considera fora do horário. */
  async contarFora(ini, fim, barbeiroId, foraDe) {
    let q = sb.from('agendamentos').select('inicio, fim, barbeiro_id')
      .eq('barbearia_id', BARBEARIA_ID).eq('status', 'confirmado')
      .gte('inicio', new Date(`${ini}T00:00:00${OFFSET}`).toISOString())
      .lt('inicio', new Date(new Date(`${fim}T00:00:00${OFFSET}`).getTime() + 86400000).toISOString());
    if (barbeiroId) q = q.eq('barbeiro_id', barbeiroId);
    const { data } = await q;
    return (data || []).filter(foraDe).length;
  },

  async adicionar(evento) {
    evento.preventDefault();
    const ini = $('#especial-inicio').value;
    const fim = $('#especial-fim').value;
    const abre = $('#especial-abre').value;
    const fecha = $('#especial-fecha').value;
    const barbeiroId = $('#especial-barbeiro').value || null;
    if (!ini || !fim || !abre || !fecha) return feedback('Preencha as datas e os horários.', 'erro');
    if (fim < ini) return feedback('A data final não pode ser antes da inicial.', 'erro');
    if (fim < partesNoFuso(new Date()).ymd) return feedback('Esse período já passou.', 'erro');
    if (abre >= fecha) return feedback('A abertura deve ser antes do fechamento.', 'erro');

    // Encurtar o horário com gente já marcada fora dele: avisa antes (eles continuam valendo).
    const fora = await this.contarFora(ini, fim, barbeiroId, (a) => formatarHora(a.inicio) < abre || formatarHora(a.fim) > fecha);
    if (fora) {
      const ok = await confirmar({
        titulo: 'Agendamentos fora do novo horário',
        texto: `${fora} agendamento${fora > 1 ? 's' : ''} já marcado${fora > 1 ? 's' : ''} nesse período fica${fora > 1 ? 'm' : ''} fora do horário novo (continua${fora > 1 ? 'm' : ''} valendo). Criar mesmo assim?`,
        confirmarLabel: 'Sim, criar',
      });
      if (!ok) return;
    }

    const { error } = await sb.from('horarios_especiais').insert({
      barbearia_id: BARBEARIA_ID, barbeiro_id: barbeiroId, data_inicio: ini, data_fim: fim, abre, fecha,
      inclui_fechados: $('#especial-inclui-fechados').checked,
    });
    if (error) return feedback('Não foi possível criar o horário especial.', 'erro');

    evento.target.reset();
    this.padraoDatas();
    evento.target.closest('details').open = false;
    feedback(`Horário especial criado: ${this.dmy(ini)} a ${this.dmy(fim)}, das ${abre} às ${fecha}.`);
    this.carregar();
  },

  async remover(id) {
    const e = (this.itens || []).find((x) => x.id === id);
    if (!e) return;
    // Voltando ao horário normal, quem já marcou fora dele continua marcado: avisa quantos são.
    const { data: semanais } = await sb.from('horarios_funcionamento')
      .select('barbeiro_id, dia_semana, abre, fecha, fechado').eq('barbearia_id', BARBEARIA_ID);
    const normal = (a) => (semanais || []).find((h) => h.barbeiro_id === a.barbeiro_id && h.dia_semana === partesNoFuso(new Date(a.inicio)).diaSemana);
    const fora = await this.contarFora(e.data_inicio, e.data_fim, e.barbeiro_id, (a) => {
      const h = normal(a);
      return !h || h.fechado || formatarHora(a.inicio) < h.abre.slice(0, 5) || formatarHora(a.fim) > h.fecha.slice(0, 5);
    });
    const ok = await confirmar({
      titulo: 'Remover horário especial?',
      texto: 'Nesse período o horário volta ao normal.' + (fora
        ? ` Atenção: ${fora} agendamento${fora > 1 ? 's' : ''} já marcado${fora > 1 ? 's' : ''} fica${fora > 1 ? 'm' : ''} fora do horário normal — continua${fora > 1 ? 'm' : ''} valendo e aparece${fora > 1 ? 'm' : ''} na agenda.`
        : ''),
      confirmarLabel: 'Sim, remover',
    });
    if (!ok) return;
    const { error } = await sb.from('horarios_especiais').delete().eq('id', id);
    if (error) return feedback('Não foi possível remover.', 'erro');
    feedback('Horário especial removido. O horário voltou ao normal nesse período.');
    this.carregar();
  },
};

/* ============================================================
   AUSÊNCIAS / FÉRIAS / BLOQUEIOS (por barbeiro)
============================================================ */
const Ausencias = {
  init() {
    $('#form-nova-ausencia').addEventListener('submit', (e) => this.adicionar(e));
    $('#ausencias-barbeiro').addEventListener('change', () => this.carregar());
  },

  popularSeletor(barbeiros) {
    const seletor = $('#ausencias-barbeiro');
    const anterior = seletor.value;
    if (!barbeiros || !barbeiros.length) {
      seletor.innerHTML = '';
      $('#lista-ausencias').innerHTML = '<p class="app-aviso-passo">Cadastre um barbeiro na aba Barbeiros primeiro.</p>';
      return;
    }
    seletor.innerHTML = barbeiros.map((b) => `<option value="${b.id}">${escaparHtml(b.nome)}</option>`).join('');
    if (anterior && barbeiros.some((b) => b.id === anterior)) seletor.value = anterior;
    this.carregar();
  },

  async carregar() {
    const area = $('#lista-ausencias');
    const barbeiroId = $('#ausencias-barbeiro').value;
    if (!barbeiroId) return;

    const { data, error } = await sb
      .from('bloqueios')
      .select('id, inicio, fim, motivo')
      .eq('barbeiro_id', barbeiroId)
      .gt('fim', new Date().toISOString())
      .order('inicio');

    if (error) { area.innerHTML = '<p class="app-erro">Erro ao carregar ausências.</p>'; return; }
    if (!data.length) { area.innerHTML = '<p class="app-aviso-passo">Nenhuma ausência futura para este barbeiro.</p>'; return; }

    area.innerHTML = data.map((b) => `
      <article class="cartao-agendamento vidro" data-id="${b.id}">
        <div class="cartao-agendamento__info">
          <strong>${formatarDataHora(b.inicio)} → ${formatarDataHora(b.fim)}</strong>
          <span>${escaparHtml(b.motivo || 'Indisponível')}</span>
        </div>
        <div class="cartao-agendamento__acoes">
          <button class="acao-apagar acao-remover-ausencia" type="button" aria-label="Remover ausência" title="Remover ausência"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6"/><path d="M10 11v6M14 11v6"/></svg></button>
        </div>
      </article>`).join('');

    $$('.acao-remover-ausencia', area).forEach((btn) =>
      btn.addEventListener('click', () => this.remover(btn.closest('[data-id]').dataset.id)));
  },

  async adicionar(evento) {
    evento.preventDefault();
    const barbeiroId = $('#ausencias-barbeiro').value;
    if (!barbeiroId) return feedback('Selecione um barbeiro.', 'erro');

    const ini = $('#ausencia-inicio').value; // ex.: "2026-07-24T10:00" (hora local da barbearia)
    const fim = $('#ausencia-fim').value;
    if (!ini || !fim) return feedback('Informe início e fim da ausência.', 'erro');

    const inicioIso = new Date(`${ini}:00${OFFSET}`).toISOString();
    const fimIso = new Date(`${fim}:00${OFFSET}`).toISOString();
    if (fimIso <= inicioIso) return feedback('O fim deve ser depois do início.', 'erro');

    const { error } = await sb.from('bloqueios').insert({
      barbeiro_id: barbeiroId,
      inicio: inicioIso,
      fim: fimIso,
      motivo: $('#ausencia-motivo').value.trim() || null,
      barbearia_id: BARBEARIA_ID,
    });
    if (error) return feedback('Não foi possível adicionar a ausência.', 'erro');

    evento.target.reset();
    feedback('Ausência adicionada. Os horários nesse período ficam indisponíveis.');
    this.carregar();
  },

  async remover(id) {
    const ok = await confirmar({
      titulo: 'Remover ausência?',
      texto: 'O barbeiro volta a ficar disponível nesse período.',
      confirmarLabel: 'Sim, remover',
    });
    if (!ok) return;
    const { error } = await sb.from('bloqueios').delete().eq('id', id);
    if (error) return feedback('Não foi possível remover.', 'erro');
    feedback('Ausência removida.');
    this.carregar();
  },
};

/* ============================================================
   RELATÓRIOS (dashboard do mês)
   ------------------------------------------------------------
   Conta cortes concluídos, agendados e cancelados no mês
   corrente e apura o faturamento — medido SÓ pelos concluídos.
============================================================ */
const Relatorios = {
  mesCalendario: null, // Date (UTC, dia 1) do mês exibido no seletor de período
  rangeInicio: null,   // ymd do início do período personalizado
  rangeFim: null,      // ymd do fim do período personalizado

  init() {
    $('#relatorios-atualizar')?.addEventListener('click', () => this.carregar());
    $('#relatorios-barbeiro')?.addEventListener('change', () => this.carregar());
    this.montarCalendario();
  },

  formatarData(ymd) {
    const [a, m, d] = ymd.split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, d)).toLocaleDateString('pt-BR', { timeZone: 'UTC', day: '2-digit', month: 'short' });
  },

  /** Renderiza o calendário de escolha de período: 1º clique marca o início, 2º marca o fim */
  montarCalendario() {
    const area = $('#relatorios-calendario');
    if (!area) return;

    const hojeYmd = partesNoFuso(new Date()).ymd;
    const [hAno, hMes] = hojeYmd.split('-').map(Number);
    if (!this.mesCalendario) this.mesCalendario = new Date(Date.UTC(hAno, hMes - 1, 1));
    const ano = this.mesCalendario.getUTCFullYear();
    const mes = this.mesCalendario.getUTCMonth();

    const chaveMes = (a, m) => `${a}-${String(m + 1).padStart(2, '0')}`;
    const podeAvancar = chaveMes(ano, mes) < hojeYmd.slice(0, 7); // sem relatório do futuro

    const primeiro = new Date(Date.UTC(ano, mes, 1));
    const lead = (primeiro.getUTCDay() + 6) % 7; // 0=seg … 6=dom
    const inicioGrade = new Date(Date.UTC(ano, mes, 1 - lead));
    const semana = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];

    let celulas = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(inicioGrade.getTime() + i * 86400000);
      const cm = d.getUTCMonth();
      const ymd = `${d.getUTCFullYear()}-${String(cm + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      const futuro = ymd > hojeYmd;
      const noIntervalo = this.rangeInicio && this.rangeFim && ymd > this.rangeInicio && ymd < this.rangeFim;
      const extremo = ymd === this.rangeInicio || ymd === this.rangeFim;

      const cls = ['dia-cel'];
      if (cm !== mes) cls.push('dia-cel--fora');
      if (futuro) cls.push('dia-cel--fechado');
      else cls.push('dia-cel--livre');
      if (ymd === hojeYmd) cls.push('dia-cel--hoje');
      if (noIntervalo) cls.push('dia-cel--intervalo');
      if (extremo) cls.push('dia-cel--escolhido');

      const attrs = futuro ? 'disabled' : `data-ymd="${ymd}"`;
      celulas += `<button type="button" class="${cls.join(' ')}" ${attrs}>${d.getUTCDate()}</button>`;
    }

    const rotulo = this.rangeInicio
      ? (this.rangeFim ? `${this.formatarData(this.rangeInicio)} — ${this.formatarData(this.rangeFim)}` : `${this.formatarData(this.rangeInicio)} — escolha o dia final`)
      : 'Selecione o dia inicial e o dia final do período.';

    area.innerHTML = `
      <p class="app-aviso-passo">${rotulo}</p>
      <div class="calendario__topo">
        <span class="calendario__mes">${primeiro.toLocaleDateString('pt-BR', { timeZone: 'UTC', month: 'long', year: 'numeric' })}</span>
        <div class="calendario__nav">
          <button type="button" class="calendario__seta" data-nav="-1" aria-label="Mês anterior">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>
          </button>
          <button type="button" class="calendario__seta" data-nav="1" aria-label="Próximo mês" ${podeAvancar ? '' : 'disabled'}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
          </button>
        </div>
      </div>
      <div class="calendario__semana">${semana.map((s) => `<span>${s}</span>`).join('')}</div>
      <div class="calendario__grade">${celulas}</div>
      ${this.rangeInicio ? '<button class="link-sutil" type="button" id="relatorios-periodo-limpar">Voltar para o mês atual</button>' : ''}`;

    $$('.calendario__seta', area).forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        this.mesCalendario = new Date(Date.UTC(ano, mes + Number(btn.dataset.nav), 1));
        this.montarCalendario();
      });
    });

    $$('.dia-cel--livre', area).forEach((btn) => {
      btn.addEventListener('click', () => {
        const ymd = btn.dataset.ymd;
        if (!this.rangeInicio || this.rangeFim) {
          this.rangeInicio = ymd;
          this.rangeFim = null;
        } else if (ymd < this.rangeInicio) {
          this.rangeFim = this.rangeInicio;
          this.rangeInicio = ymd;
        } else {
          this.rangeFim = ymd;
        }
        this.montarCalendario();
        if (this.rangeInicio && this.rangeFim) this.carregar();
      });
    });

    $('#relatorios-periodo-limpar')?.addEventListener('click', () => {
      this.rangeInicio = null;
      this.rangeFim = null;
      this.montarCalendario();
      this.carregar();
    });
  },

  /** Preenche o seletor: "Todos os barbeiros" + cada barbeiro. Chamado por Barbeiros.carregar() */
  popularSeletor(barbeiros) {
    const seletor = $('#relatorios-barbeiro');
    if (!seletor) return;
    const anterior = seletor.value;
    seletor.innerHTML = ['<option value="">Todos os barbeiros</option>']
      .concat((barbeiros || []).map((b) => `<option value="${b.id}">${escaparHtml(b.nome)}</option>`))
      .join('');
    if (anterior && (barbeiros || []).some((b) => b.id === anterior)) seletor.value = anterior;
  },

  /** Início do mês corrente e do mês seguinte, no fuso da barbearia */
  intervaloMes() {
    const { ymd } = partesNoFuso(new Date());
    const [ano, mes] = ymd.split('-').map(Number);
    const dois = (n) => String(n).padStart(2, '0');
    const inicio = new Date(`${ano}-${dois(mes)}-01T00:00:00${OFFSET}`);
    const proxAno = mes === 12 ? ano + 1 : ano;
    const proxMes = mes === 12 ? 1 : mes + 1;
    const fim = new Date(`${proxAno}-${dois(proxMes)}-01T00:00:00${OFFSET}`);
    return { inicio, fim };
  },

  /** Início do mês anterior, no fuso da barbearia */
  inicioMesAnterior() {
    const { ymd } = partesNoFuso(new Date());
    const [ano, mes] = ymd.split('-').map(Number);
    const dois = (n) => String(n).padStart(2, '0');
    const a = mes === 1 ? ano - 1 : ano;
    const m = mes === 1 ? 12 : mes - 1;
    return new Date(`${a}-${dois(m)}-01T00:00:00${OFFSET}`);
  },

  /** Hora (0–23) de um timestamp no fuso da barbearia */
  horaNoFuso(iso) {
    return Number(new Intl.DateTimeFormat('pt-BR', {
      timeZone: FUSO, hour: '2-digit', hourCycle: 'h23',
    }).format(new Date(iso)));
  },

  /** Item mais frequente por uma chave. Retorna { chave, total } ou null. */
  top(itens, chaveDe) {
    const contagem = new Map();
    for (const it of itens) {
      const k = chaveDe(it);
      if (k === null || k === undefined) continue;
      contagem.set(k, (contagem.get(k) || 0) + 1);
    }
    let chave = null, total = 0;
    for (const [k, n] of contagem) if (n > total) { total = n; chave = k; }
    return total ? { chave, total } : null;
  },

  /** Variação percentual entre dois números. Retorna { txt, cls }. */
  variacao(atual, anterior) {
    // Sem base no mês passado (era zero): não dá para calcular %, só informar que não há comparação
    if (!anterior) return { txt: 'sem dados no mês passado', cls: atual ? 'sobe' : '' };
    const pct = Math.round(((atual - anterior) / anterior) * 100);
    return { txt: `${pct >= 0 ? '+' : ''}${pct}% vs. mês passado`, cls: pct >= 0 ? 'sobe' : 'desce' };
  },

  async carregar() {
    const area = $('#relatorios-conteudo');
    area.innerHTML = '<p class="app-carregando">Carregando relatórios…</p>';

    // Período personalizado (calendário) tem prioridade sobre o mês corrente.
    const comPeriodo = Boolean(this.rangeInicio && this.rangeFim);
    let inicio, fim, rotulo;
    if (comPeriodo) {
      inicio = new Date(`${this.rangeInicio}T00:00:00${OFFSET}`);
      fim = new Date(new Date(`${this.rangeFim}T00:00:00${OFFSET}`).getTime() + 86400000);
      rotulo = `${this.formatarData(this.rangeInicio)} a ${this.formatarData(this.rangeFim)}`;
    } else {
      ({ inicio, fim } = this.intervaloMes());
      rotulo = inicio.toLocaleDateString('pt-BR', { timeZone: FUSO, month: 'long', year: 'numeric' });
    }
    $('#relatorios-mes').textContent = rotulo;

    const barbeiroId = Estado.meuBarbeiro || $('#relatorios-barbeiro')?.value;
    const consulta = (de, ate, campos) => {
      let q = sb.from('agendamentos').select(campos)
        .eq('barbearia_id', BARBEARIA_ID)
        .gte('inicio', de.toISOString()).lt('inicio', ate.toISOString());
      if (barbeiroId) q = q.eq('barbeiro_id', barbeiroId); // vazio = total da barbearia
      return q;
    };

    // Comparação com "mesmo trecho do mês anterior" só faz sentido no modo mês corrente.
    const buscaAnterior = comPeriodo ? Promise.resolve({ data: [] }) : (() => {
      const prevInicio = this.inicioMesAnterior();
      const prevFim = new Date(prevInicio.getTime() + (Date.now() - inicio.getTime()));
      return consulta(prevInicio, prevFim, 'status, via_assinatura, valor_centavos, agendamento_servicos(preco_centavos, servicos(nome))');
    })();

    // A mensalidade é receita do MÊS, não da visita. Só entra na visão de mês
    // fechado e da barbearia inteira: num recorte de dias ela não caberia, e
    // por barbeiro não dá para dividir (o assinante é da barbearia, não de um).
    const comMensalidades = !comPeriodo && !barbeiroId;
    const buscaAssinantes = comMensalidades
      ? sb.from('assinaturas').select('servicos(mensalidade_centavos)').eq('barbearia_id', BARBEARIA_ID)
      : Promise.resolve({ data: [] });
    // De out/2026 em diante só entra a mensalidade marcada como paga (com o
    // valor congelado no dia do pagamento). Setembro segue somando tudo.
    const mesAtual = mesDoDia(partesNoFuso(new Date()).ymd);
    const soPagas = comMensalidades && mesAtual >= INICIO_MENSALIDADE_PAGA;
    const buscaPagas = soPagas
      ? sb.from('pagamentos_assinatura').select('valor_centavos').eq('barbearia_id', BARBEARIA_ID).eq('mes', mesAtual)
      : Promise.resolve({ data: [] });

    // Comissão só existe pra barbeiro funcionário (linha em equipe) — o
    // próprio Daniel não tem, então no filtro dele nada aparece.
    const buscaComissao = barbeiroId
      ? sb.from('equipe').select('comissao_pct').eq('barbeiro_id', barbeiroId).maybeSingle()
      : Promise.resolve({ data: null });

    const [atual, anterior, assinantes, comissaoRes, pagas] = await Promise.all([
      consulta(inicio, fim, 'status, inicio, via_assinatura, valor_centavos, agendamento_servicos(preco_centavos, servicos(nome))'),
      buscaAnterior,
      buscaAssinantes,
      buscaComissao,
      buscaPagas,
    ]);

    if (atual.error || anterior.error || assinantes.error || pagas.error) {
      area.innerHTML = '<p class="app-erro">Erro ao carregar os relatórios.</p>';
      return;
    }

    const data = atual.data;
    // ponytail: faturamento agora conta desde "confirmado" (não precisa esperar "concluído")
    // Falta = valor zerado, desconta automaticamente
    const prestado = (a) => a.status !== 'cancelado';
    const concluidos = data.filter(prestado);
    const ativos = data.filter((a) => a.status !== 'cancelado');
    // Só o que foi cobrado no balcão: visita de assinante vale 0 aqui.
    const faturamentoServicos = concluidos.reduce((s, a) => s + valorCobrado(a), 0);
    const mensalidades = soPagas
      ? (pagas.data || []).reduce((s, p) => s + p.valor_centavos, 0)
      : (assinantes.data || []).reduce((s, a) => s + (a.servicos?.mensalidade_centavos || 0), 0);
    const faturamento = faturamentoServicos + mensalidades;

    const prevConcluidos = anterior.data.filter(prestado);
    const prevFaturamento = prevConcluidos.reduce((s, a) => s + valorCobrado(a), 0);

    // cada serviço individual dos agendamentos ativos (um agendamento pode ter vários)
    const servicosVendidos = ativos.flatMap((a) => servicosResumo(a).itens);

    const pct = comissaoRes.data ? Number(comissaoRes.data.comissao_pct) : null;

    area.innerHTML = this.render({
      comPeriodo,
      comissao: pct === null ? null : {
        pct,
        valor: Math.round((faturamentoServicos * pct) / 100),
        rotulo: Estado.meuBarbeiro ? 'Sua comissão' : 'Comissão',
      },
      concluidos: concluidos.length,
      agendados: data.filter((a) => a.status === 'confirmado').length,
      cancelados: data.filter((a) => a.status === 'cancelado').length,
      faturamento,
      faturamentoServicos,
      mensalidades,
      assinantes: (assinantes.data || []).length,
      pagas: soPagas ? (pagas.data || []).length : null,
      comMensalidades,
      // Compara só serviços: não há histórico de assinantes para comparar
      // mensalidade de um mês com a do outro.
      varFaturamento: comPeriodo ? null : this.variacao(faturamentoServicos, prevFaturamento),
      varCortes: comPeriodo ? null : this.variacao(concluidos.length, prevConcluidos.length),
      servicoTop: this.top(servicosVendidos, (s) => s.nome),
      diaTop: this.top(ativos, (a) => partesNoFuso(new Date(a.inicio)).diaSemana),
      horaTop: this.top(ativos, (a) => this.horaNoFuso(a.inicio)),
    });
  },

  render(m) {
    const cartao = (tipo, icone, valor, rotulo) => `
      <div class="rel-cartao rel-cartao--${tipo}">
        <span class="rel-cartao__icone" aria-hidden="true">${icone}</span>
        <strong class="rel-cartao__valor">${valor}</strong>
        <span class="rel-cartao__rotulo">${rotulo}</span>
      </div>`;

    const destaque = (rotulo, valor, sub) => `
      <div class="rel-destaque">
        <span>${rotulo}</span>
        <strong>${valor}</strong>
        ${sub ? `<small>${sub}</small>` : ''}
      </div>`;

    const iCheck = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
    const iCal = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';
    const iX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';

    const servicoNome = m.servicoTop ? escaparHtml(m.servicoTop.chave) : '—';
    const diaNome = m.diaTop ? DIAS_SEMANA[m.diaTop.chave] : '—';
    const horaFaixa = m.horaTop ? `${m.horaTop.chave}h–${m.horaTop.chave + 1}h` : '—';

    return `
      <div class="rel-cartoes">
        ${cartao('concluido', iCheck, m.concluidos, 'Cortes concluídos')}
        ${cartao('agendado', iCal, m.agendados, 'Agendados')}
        ${cartao('cancelado', iX, m.cancelados, 'Cancelados')}
      </div>

      <div class="rel-financeiro vidro">
        <div class="rel-financeiro__topo">
          <span class="rel-financeiro__rotulo">Faturamento ${m.comPeriodo ? 'do período' : 'do mês'}</span>
          <span class="rel-financeiro__nota">${m.comMensalidades
            ? (m.pagas !== null ? 'Serviços do mês + mensalidades pagas' : 'Serviços do mês + mensalidades')
            : 'Somente serviços realizados no período'}</span>
        </div>
        <strong class="rel-financeiro__valor">${formatarPreco(m.faturamento)}</strong>
        ${m.comissao ? `
        <p class="rel-comissao">
          <span>${m.comissao.rotulo} (${String(m.comissao.pct).replace('.', ',')}%)</span>
          <strong>${formatarPreco(m.comissao.valor)}</strong>
        </p>` : ''}
        ${m.comPeriodo ? '' : `
        <p class="rel-comparacao">
          <span class="rel-variacao rel-variacao--${m.varFaturamento.cls}">Serviços: ${m.varFaturamento.txt}</span>
          <span class="rel-variacao rel-variacao--${m.varCortes.cls}">Cortes: ${m.varCortes.txt}</span>
          <small>Compara até o mesmo dia do mês anterior, não o mês inteiro</small>
        </p>`}
        <div class="rel-financeiro__extra">
          <div>
            <span>Serviços realizados</span>
            <strong>${formatarPreco(m.faturamentoServicos)}</strong>
          </div>
          ${m.comMensalidades ? `
          <div>
            <span>Mensalidades${m.pagas !== null
              ? ` · ${m.pagas} de ${m.assinantes} pagas`
              : (m.assinantes ? ` · ${m.assinantes} assinante${m.assinantes > 1 ? 's' : ''}` : '')}</span>
            <strong>${formatarPreco(m.mensalidades)}</strong>
          </div>` : ''}
          <div>
            <span>Atendimentos</span>
            <strong>${m.concluidos}</strong>
          </div>
        </div>
      </div>

      <div class="rel-destaques vidro">
        ${destaque('Serviço mais vendido', servicoNome, m.servicoTop ? `${m.servicoTop.total} no mês` : 'sem dados ainda')}
        ${destaque('Dia mais cheio', diaNome, m.diaTop ? `${m.diaTop.total} atendimentos` : 'sem dados ainda')}
        ${destaque('Horário de pico', horaFaixa, m.horaTop ? `${m.horaTop.total} atendimentos` : 'sem dados ainda')}
      </div>`;
  },
};

/* ============================================================
   ABAS DO PAINEL
============================================================ */
const AbasAdmin = {
  init() {
    // Logo do cabeçalho volta pra Agenda em vez de sair do painel — é a área
    // de trabalho do Daniel, ele não quer perder o painel sem querer.
    $('#logo-painel')?.addEventListener('click', (e) => {
      e.preventDefault();
      $('#aba-agenda').click();
    });

    const mapa = {
      agenda: 'painel-agenda',
      relatorios: 'painel-relatorios',
      servicos: 'painel-servicos',
      assinantes: 'painel-assinantes',
      barbeiros: 'painel-barbeiros',
      horarios: 'painel-horarios',
      ausencias: 'painel-ausencias',
    };
    Object.keys(mapa).forEach((chave) => {
      $(`#aba-${chave}`).addEventListener('click', () => {
        Object.entries(mapa).forEach(([k, painelId]) => {
          const ativa = k === chave;
          $(`#aba-${k}`).classList.toggle('ativa', ativa);
          $(`#aba-${k}`).setAttribute('aria-selected', ativa);
          $(`#${painelId}`).hidden = !ativa;
        });
        // Recarrega os números sempre que a aba é aberta
        if (chave === 'relatorios') Relatorios.carregar();
        if (chave === 'assinantes') Assinantes.carregar();
      });
    });
  },
};

/* ============================================================
   MENU DO PAINEL (mobile) — gaveta lateral aberta pelo hambúrguer
============================================================ */
const MenuPainel = {
  init() {
    this.botao = $('#painel-menu-toggle');
    this.painel = $('#abas-lateral');
    this.fundo = $('#painel-overlay');
    if (!this.botao || !this.painel) return;

    this.botao.addEventListener('click', () => this.alternar());
    this.fundo?.addEventListener('click', () => this.fechar());

    // Escolher uma seção fecha a gaveta automaticamente
    $$('.aba', this.painel).forEach((aba) => {
      aba.addEventListener('click', () => this.fechar());
    });

    document.addEventListener('keydown', (evento) => {
      if (evento.key === 'Escape' && this.estaAberto()) {
        this.fechar();
        this.botao.focus();
      }
    });
  },

  estaAberto() {
    return this.botao.getAttribute('aria-expanded') === 'true';
  },

  alternar() {
    this.estaAberto() ? this.fechar() : this.abrir();
  },

  abrir() {
    this.botao.setAttribute('aria-expanded', 'true');
    this.botao.setAttribute('aria-label', 'Fechar menu');
    this.painel.classList.add('aberta');
    this.fundo?.classList.add('aberta');
    travarRolagem();
  },

  fechar() {
    this.botao.setAttribute('aria-expanded', 'false');
    this.botao.setAttribute('aria-label', 'Abrir menu');
    this.painel.classList.remove('aberta');
    this.fundo?.classList.remove('aberta');
    destravarRolagem();
  },
};

/* ============================================================
   DROPDOWN ESTILIZADO
   ------------------------------------------------------------
   Substitui a lista nativa do <select> (que segue o estilo do
   navegador/SO) por uma lista no visual do site, mantendo o
   <select> por trás — todo o resto do código lê .value e o
   evento 'change' normalmente. Se o JS falhar, o select nativo
   (já estilizado no CSS) continua funcionando.
============================================================ */
function estilizarSelect(select) {
  const wrap = document.createElement('div');
  wrap.className = 'select-bonito';
  select.parentNode.insertBefore(wrap, select);
  wrap.appendChild(select);
  select.classList.add('select-bonito__nativo');

  const botao = document.createElement('button');
  botao.type = 'button';
  botao.className = 'select-bonito__botao';
  botao.setAttribute('aria-haspopup', 'listbox');
  botao.setAttribute('aria-expanded', 'false');

  const lista = document.createElement('div');
  lista.className = 'select-bonito__lista';
  lista.setAttribute('role', 'listbox');
  lista.hidden = true;

  wrap.append(botao);
  // A lista vai direto no <body>, não dentro do wrap: um ancestral com
  // backdrop-filter (.vidro, usado nos formulários) vira o "containing
  // block" de todo position:fixed dentro dele, então top/left calculados
  // para a viewport saem errados se a lista ficar presa ali dentro.
  document.body.appendChild(lista);

  const fechar = () => { lista.hidden = true; botao.classList.remove('aberto'); botao.setAttribute('aria-expanded', 'false'); };
  const posicionar = () => {
    const r = botao.getBoundingClientRect();
    // window.innerHeight inclui área que a barra do Safari cobre por cima —
    // visualViewport.height é a altura realmente visível/tocável. Sem isso,
    // um botão perto do fim da tela abre a lista pra baixo e o(s) último(s)
    // item(ns) ficam atrás da barra, impossíveis de tocar.
    const alturaVisivel = window.visualViewport?.height ?? window.innerHeight;
    const espacoAbaixo = alturaVisivel - r.bottom - 6;
    const espacoAcima = r.top - 6;
    const ALTURA_MAX = 260;
    const ALTURA_MIN = 120; // abaixo disso não compensa listar, melhor virar pra cima

    lista.style.left = `${r.left}px`;
    lista.style.width = `${r.width}px`;

    if (espacoAbaixo >= ALTURA_MIN || espacoAbaixo >= espacoAcima) {
      lista.style.top = `${r.bottom + 6}px`;
      lista.style.bottom = 'auto';
      lista.style.maxHeight = `${Math.max(ALTURA_MIN, Math.min(ALTURA_MAX, espacoAbaixo))}px`;
    } else {
      lista.style.top = 'auto';
      lista.style.bottom = `${alturaVisivel - r.top + 6}px`;
      lista.style.maxHeight = `${Math.max(ALTURA_MIN, Math.min(ALTURA_MAX, espacoAcima))}px`;
    }
  };
  const abrir = () => {
    posicionar(); // recalcula a cada abertura — a página pode ter rolado ou o layout mudado
    lista.hidden = false;
    botao.classList.add('aberto');
    botao.setAttribute('aria-expanded', 'true');
  };

  // A posição também precisa ser refeita DEPOIS de aberta: a fonte do Google
  // Fonts pode terminar de carregar um instante depois do clique (comum em
  // 4G) e empurrar todo o layout, deixando a lista presa na posição antiga
  // enquanto o botão já está em outro lugar — o vão que aparecia entre eles.
  document.fonts?.ready.then(() => { if (!lista.hidden) posicionar(); });
  window.addEventListener('resize', () => { if (!lista.hidden) posicionar(); });

  // Rolar a página é o gatilho mais comum de todos: o botão está no fluxo
  // normal e se move com o scroll, mas a lista é position:fixed presa nas
  // coordenadas do clique — sem isto ela ficava para trás, "flutuando"
  // longe do botão. Fecha em vez de tentar seguir: mais simples e sem o
  // custo de recalcular a cada evento de scroll. capture:true pega o
  // scroll de qualquer contêiner rolável, não só da página inteira.
  window.addEventListener('scroll', (e) => {
    // e.target do scroll da própria janela é o objeto `window`, não um nó —
    // .contains() só aceita Node, daí o "instanceof Node" antes de checar.
    if (!lista.hidden && !(e.target instanceof Node && lista.contains(e.target))) fechar();
  }, { capture: true, passive: true });

  function render() {
    const atual = select.options[select.selectedIndex];
    botao.textContent = atual ? atual.textContent : 'Selecione…';
    lista.innerHTML = '';
    [...select.options].forEach((opt) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'select-bonito__opcao' + (opt.selected ? ' select-bonito__opcao--ativa' : '');
      item.textContent = opt.textContent;
      item.setAttribute('role', 'option');
      item.addEventListener('click', () => {
        select.value = opt.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        fechar();
        render();
      });
      lista.appendChild(item);
    });
  }

  botao.addEventListener('click', () => (lista.hidden ? abrir() : fechar()));
  document.addEventListener('click', (e) => { if (!wrap.contains(e.target) && !lista.contains(e.target)) fechar(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });

  // As options são preenchidas dinamicamente (popularSeletor) — re-renderiza sozinho
  new MutationObserver(render).observe(select, { childList: true });
  render();
}

/* ============================================================
   INICIALIZAÇÃO
============================================================ */
/* ============================================================
   JANELAS LIVRES + FAIXA DESLIZANTE
   Base do "Fechar agenda" e do "Modo livre": as duas telas primeiro
   perguntam em qual buraco da agenda mexer, depois deixam arrastar o
   início e o fim dentro dele.
============================================================ */
const PASSO_FAIXA_MS = 5 * 60000; // 5 min: o Daniel encaixa em janelas curtas
const PASSO_MINUTOS_ADMIN = 30;   // mesma grade base da tela do cliente

/** Expediente e ocupações (almoço, bloqueios, agendamentos) do barbeiro no dia, em ms; null se fechado. */
async function agendaDoDia(barbeiroId, ymd) {
  const [ocupadosRes, horarioRes] = await Promise.all([
    sb.rpc('horarios_ocupados', { dia: ymd, barbeiro: barbeiroId }),
    // Expediente do dia: o semanal, ou o horário especial do período (ex.: 20 a 31/12)
    sb.rpc('horario_do_dia', { p_barbeiro: barbeiroId, p_dia: ymd }).then(({ data, error }) => ({ data: data?.[0] || null, error })),
  ]);

  const h = horarioRes.data;
  if (ocupadosRes.error || horarioRes.error || !h || h.fechado || !h.abre || !h.fecha) return null;

  return {
    abre: new Date(`${ymd}T${h.abre}${OFFSET}`).getTime(),
    fecha: new Date(`${ymd}T${h.fecha}${OFFSET}`).getTime(),
    ocupados: (ocupadosRes.data || [])
      .map((o) => ({ inicio: new Date(o.inicio).getTime(), fim: new Date(o.fim).getTime() }))
      .sort((a, b) => a.inicio - b.inicio),
  };
}

/** Intervalos livres do barbeiro no dia, já descontando almoço, bloqueios e agendamentos. */
async function janelasLivres(barbeiroId, ymd) {
  const agenda = await agendaDoDia(barbeiroId, ymd);
  return agenda ? janelasDe(agenda) : [];
}

function janelasDe({ abre, fecha, ocupados }) {
  const janelas = [];
  let cursor = abre;
  for (const o of ocupados) {
    if (o.inicio > cursor) janelas.push({ inicio: cursor, fim: Math.min(o.inicio, fecha) });
    cursor = Math.max(cursor, o.fim);
  }
  if (cursor < fecha) janelas.push({ inicio: cursor, fim: fecha });

  // Janelas menores que um passo não dão para encaixar nada.
  return janelas.filter((j) => j.fim - j.inicio >= PASSO_FAIXA_MS);
}

const soHora = (ms) => formatarHora(new Date(ms).toISOString());

/**
 * Liga dois <input type="range"> como uma faixa de início/fim dentro de uma
 * janela. Devolve { definirJanela, ler } — `ler` dá os dois instantes em ms.
 */
function faixaDeslizante({ de, ate, mostrador }) {
  let base = 0;
  const sincronizar = () => {
    // Não deixa as bolinhas se cruzarem: cada uma empurra a outra um passo.
    if (+de.value >= +ate.value) {
      if (document.activeElement === de) de.value = +ate.value - 1;
      else ate.value = +de.value + 1;
    }
    mostrador.textContent = `${soHora(base + +de.value * PASSO_FAIXA_MS)} às ${soHora(base + +ate.value * PASSO_FAIXA_MS)}`;
  };

  de.addEventListener('input', sincronizar);
  ate.addEventListener('input', sincronizar);

  return {
    definirJanela(janela) {
      base = janela.inicio;
      const passos = Math.round((janela.fim - janela.inicio) / PASSO_FAIXA_MS);
      [de, ate].forEach((el) => { el.min = 0; el.max = passos; el.step = 1; });
      de.value = 0;
      ate.value = passos;
      sincronizar();
    },
    ler() {
      return {
        inicio: new Date(base + +de.value * PASSO_FAIXA_MS),
        fim: new Date(base + +ate.value * PASSO_FAIXA_MS),
      };
    },
  };
}

/** Preenche um <select> com as janelas livres e devolve a lista. */
async function preencherJanelas(select, barbeiroId, ymd) {
  const janelas = await janelasLivres(barbeiroId, ymd);
  select.innerHTML = janelas.length
    ? janelas.map((j, i) => `<option value="${i}">${soHora(j.inicio)} - ${soHora(j.fim)}</option>`).join('')
    : '<option value="">Nenhum horário livre neste dia</option>';
  return janelas;
}

/* ============================================================
   FECHAR AGENDA — o cadeado da barra inferior
============================================================ */
const FecharAgenda = {
  janelas: [],

  init() {
    this.modal = $('#modal-fechar');
    this.data = $('#fechar-data');
    this.select = $('#fechar-janela');
    this.erro = $('#erro-fechar');
    this.faixa = faixaDeslizante({ de: $('#fechar-de'), ate: $('#fechar-ate'), mostrador: $('#fechar-valor') });

    $('#agenda-fechar-horario').addEventListener('click', () => this.abrir());
    $$('[data-fechar-bloqueio]').forEach((el) => el.addEventListener('click', () => this.fechar()));
    this.data.addEventListener('change', () => this.recarregar());
    this.select.addEventListener('change', () => {
      const j = this.janelas[+this.select.value];
      if (j) this.faixa.definirJanela(j);
    });
    $('#form-fechar').addEventListener('submit', (e) => this.salvar(e));
  },

  async abrir() {
    this.erro.hidden = true;
    this.data.value = Agenda.dia;
    this.modal.hidden = false;
    travarRolagem();
    await this.recarregar();
  },

  fechar() { this.modal.hidden = true; destravarRolagem(); },

  async recarregar() {
    this.select.innerHTML = '<option>Carregando…</option>';
    this.janelas = await preencherJanelas(this.select, $('#agenda-barbeiro').value, this.data.value);
    if (this.janelas.length) this.faixa.definirJanela(this.janelas[0]);
  },

  async salvar(evento) {
    evento.preventDefault();
    this.erro.hidden = true;

    const janela = this.janelas[+this.select.value];
    if (!janela) return this.mostrarErro('Escolha um intervalo livre.');

    const { inicio, fim } = this.faixa.ler();
    if (fim <= inicio) return this.mostrarErro('O fim precisa ser depois do início.');

    const { error } = await sb.from('bloqueios').insert({
      barbeiro_id: $('#agenda-barbeiro').value,
      barbearia_id: BARBEARIA_ID,
      inicio: inicio.toISOString(),
      fim: fim.toISOString(),
      motivo: $('#fechar-motivo').value.trim() || null,
    });
    if (error) return this.mostrarErro('Não foi possível fechar esse horário.');

    $('#fechar-motivo').value = '';
    this.fechar();
    feedback(`Horário fechado: ${soHora(inicio)} às ${soHora(fim)}.`);
    Agenda.carregar();
  },

  mostrarErro(texto) {
    this.erro.textContent = texto;
    this.erro.hidden = false;
  },
};

/* ============================================================
   NOVO AGENDAMENTO — encaixe feito pelo próprio barbeiro
============================================================ */
const NovoAgendamento = {
  servicos: [],
  assinantes: [],
  janelas: [],
  livre: null, // {inicio, fim} quando o barbeiro usou o Modo livre

  init() {
    this.modal = $('#modal-novo');
    this.data = $('#novo-data');
    this.assinanteSelect = $('#novo-assinante');
    this.avisoSemConta = $('#novo-aviso-sem-conta');
    this.campoCliente = $('#campo-novo-cliente');
    this.campoCelular = $('#campo-novo-celular');
    this.campoServico = $('#campo-novo-servico');
    this.nomeInput = $('#novo-cliente');
    this.celularInput = $('#novo-celular');
    this.servico = $('#novo-servico');
    this.horario = $('#novo-horario');
    this.aviso = $('#novo-aviso-livre');
    this.erro = $('#erro-novo');

    this.modalLivre = $('#modal-livre');
    this.selectLivre = $('#livre-janela');
    this.faixaLivre = faixaDeslizante({ de: $('#livre-de'), ate: $('#livre-ate'), mostrador: $('#livre-valor') });

    $('#agenda-novo').addEventListener('click', () => this.abrir());
    $$('[data-fechar-novo]').forEach((el) => el.addEventListener('click', () => this.fechar()));
    $$('[data-fechar-livre]').forEach((el) => el.addEventListener('click', () => { this.modalLivre.hidden = true; destravarRolagem(); }));

    this.assinanteSelect.addEventListener('change', () => this.alternarAssinante());
    this.data.addEventListener('change', () => this.recarregarHorarios());
    this.servico.addEventListener('change', (e) => { if (e.target.type === 'checkbox') this.recarregarHorarios(); });
    this.horario.addEventListener('change', () => this.limparLivre());

    this.celularInput.addEventListener('input', (e) => { e.target.value = mascararCelular(e.target.value); });

    this.sugestoes = $('#novo-cliente-sugestoes');
    this.nomeInput.addEventListener('input', () => this.buscarClientes());
    this.nomeInput.addEventListener('blur', () => { this.sugestoes.hidden = true; });
    // Sem isto, tocar na sugestão tira o foco do campo primeiro, o blur
    // esconde a lista e o clique cai no vazio.
    this.sugestoes.addEventListener('pointerdown', (e) => e.preventDefault());
    this.sugestoes.addEventListener('click', (e) => {
      const item = e.target.closest('[data-i]');
      if (item) this.escolherCliente(this.encontrados[+item.dataset.i]);
    });

    $('#novo-livre').addEventListener('click', () => this.abrirLivre());
    $('#form-livre').addEventListener('submit', (e) => this.confirmarLivre(e));
    $('#form-novo-agendamento').addEventListener('submit', (e) => this.salvar(e));

    this.selectLivre.addEventListener('change', () => {
      const j = this.janelas[+this.selectLivre.value];
      if (j) this.faixaLivre.definirJanela(j);
    });
  },

  async abrir() {
    this.erro.hidden = true;
    this.limparLivre();
    this.nomeInput.value = '';
    this.celularInput.value = '';
    this.sugestoes.hidden = true;
    this.data.value = Agenda.dia;
    this.modal.hidden = false;
    travarRolagem();

    await Promise.all([this.carregarServicos(), this.carregarAssinantes()]);
    // Reconstrói o <select> (não só o .value) toda vez que o modal abre: o
    // menu customizado (estilizarSelect) só atualiza o botão visível quando
    // as opções mudam de verdade — só trocar o .value deixaria o botão
    // mostrando o nome do assinante da última vez que o painel foi aberto.
    this.assinanteSelect.innerHTML = '<option value="">— Cliente avulso —</option>' + this.assinantes
      .map((a) => `<option value="${a.id}">${escaparHtml(a.nome || a.email)} — ${escaparHtml(a.plano)}</option>`).join('');
    this.alternarAssinante();
  },

  /* Uma lista que falha não pode derrubar o modal inteiro. No celular do
     Daniel a busca dos serviços morreu depois do servidor já ter respondido
     (conexão caindo no meio, 200 no log do Supabase e nada chegando aqui) —
     como não havia try, a exceção abortava o resto do abrir() e o formulário
     ficava aberto com serviço E horário vazios, sem explicar nada. Cada
     carga agora fala por si; reabrir o modal tenta de novo. */
  async carregarServicos() {
    if (this.servicos.length) return;
    this.servico.innerHTML = '<p class="lista-servicos-novo__aviso">Carregando serviços…</p>';
    try {
      const { data, error } = await sb.from('servicos').select('id, nome, duracao_min')
        .eq('barbearia_id', BARBEARIA_ID).eq('ativo', true).eq('assinatura', false)
        .order('ordem', { ascending: true, nullsFirst: false });
      if (error) throw error;
      this.servicos = data || [];
    } catch {
      this.servico.innerHTML = '<p class="lista-servicos-novo__aviso">Não deu pra carregar os serviços — feche e abra de novo.</p>';
      return;
    }
    // O primeiro vem marcado — sem isso o Horário abre em "Escolha um
    // serviço" até o barbeiro tocar numa caixinha (o <select> antigo sempre
    // vinha com uma opção pré-selecionada, então o horário já aparecia).
    this.servico.innerHTML = this.servicos
      .map((s, i) => `
        <label class="alternador lista-servicos-novo__item">
          <input type="checkbox" value="${s.id}" ${i === 0 ? 'checked' : ''}>
          <span>${escaparHtml(s.nome)} · ${s.duracao_min}min</span>
        </label>`).join('');
  },

  async carregarAssinantes() {
    if (this.assinantes.length) return;
    try {
      const { data, error } = await sb.rpc('assinantes_admin', { p_barbearia: BARBEARIA_ID });
      if (error) throw error;
      this.assinantes = data || [];
    } catch { /* sem a lista de planos ainda dá pra agendar cliente avulso */ }
  },

  fechar() { this.modal.hidden = true; destravarRolagem(); },

  /** Digitou "Bruno" → lista todo Bruno conhecido pra tocar e preencher
   * nome + celular: quem tem conta no site e quem o Daniel já encaixou
   * antes sem cadastro. Ele nem sempre sabe o sobrenome de todo mundo.
   * ponytail: ilike não ignora acento ("joao" não acha "João") — resolver
   * exigiria a extensão unaccent + uma RPC; só vale se virar reclamação. */
  buscarClientes() {
    clearTimeout(this._timerBusca);
    const termo = this.nomeInput.value.trim();
    if (this.nomeInput.readOnly || termo.length < 2) {
      this._pedidoBusca = (this._pedidoBusca || 0) + 1; // descarta resposta que ainda estiver a caminho
      this.sugestoes.hidden = true;
      return;
    }
    this._timerBusca = setTimeout(async () => {
      const pedido = this._pedidoBusca = (this._pedidoBusca || 0) + 1;
      // % e _ são curingas do ilike — escapados pra valer como texto digitado
      const padrao = `%${termo.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const [contas, avulsos] = await Promise.all([
        sb.from('perfis').select('nome, celular')
          .eq('barbearia_id', BARBEARIA_ID).eq('papel', 'cliente')
          .ilike('nome', padrao).order('nome').limit(8),
        sb.from('agendamentos').select('cliente_nome, cliente_celular')
          .eq('barbearia_id', BARBEARIA_ID).is('cliente_id', null)
          .ilike('cliente_nome', padrao).order('inicio', { ascending: false }).limit(30),
      ]);
      if (pedido !== this._pedidoBusca) return; // chegou depois de uma digitação mais nova

      // Mesma pessoa aparece uma vez só (avulso costuma se repetir a cada visita).
      const vistos = new Set();
      const lista = [
        ...(contas.data || []).map((p) => ({ nome: p.nome, celular: p.celular })),
        ...(avulsos.data || []).map((a) => ({ nome: a.cliente_nome, celular: a.cliente_celular, semCadastro: true })),
      ].filter((c) => {
        if (!c.nome) return false;
        const chave = `${c.nome.trim().toLowerCase()}|${(c.celular || '').replace(/\D/g, '')}`;
        if (vistos.has(chave)) return false;
        vistos.add(chave);
        return true;
      }).slice(0, 8);

      this.encontrados = lista;
      this.sugestoes.innerHTML = lista.map((c, i) => `
        <button class="sugestoes-cliente__item" type="button" role="option" data-i="${i}">
          <strong>${escaparHtml(c.nome)}</strong>
          <span>${escaparHtml(c.celular ? mascararCelular(c.celular) : 'sem celular')}${c.semCadastro ? ' · sem cadastro' : ''}</span>
        </button>`).join('');
      this.sugestoes.hidden = !lista.length;
    }, 200);
  },

  escolherCliente(c) {
    this.nomeInput.value = c.nome;
    if (c.celular) this.celularInput.value = mascararCelular(c.celular);
    this.sugestoes.hidden = true;
  },

  limparLivre() {
    this.livre = null;
    this.aviso.hidden = true;
    this.horario.disabled = false;
  },

  /** Assinante escolhido no seletor, ou null se for cliente avulso. */
  assinanteAtual() {
    return this.assinantes.find((a) => a.id === this.assinanteSelect.value) || null;
  },

  /** Alterna entre os dois modos do formulário: cliente avulso (nome/celular/
   * serviço digitados) ou um assinante já conhecido (nome vem da conta dele,
   * serviço é o próprio plano — nem aparece pra escolher). Sem conta ainda,
   * mostra o aviso na hora em vez de deixar o Daniel preencher tudo e só
   * descobrir o problema quando o banco recusar. */
  alternarAssinante() {
    const a = this.assinanteAtual();
    this.sugestoes.hidden = true;

    if (!a) {
      this.campoCliente.hidden = false;
      this.campoCelular.hidden = false;
      this.campoServico.hidden = false;
      this.avisoSemConta.hidden = true;
      this.nomeInput.required = true;
      this.celularInput.required = true;
      this.nomeInput.readOnly = false;
      this.nomeInput.value = '';
      this.recarregarHorarios();
      return;
    }

    this.campoServico.hidden = true;
    this.avisoSemConta.hidden = a.tem_conta;
    if (!a.tem_conta) {
      this.avisoSemConta.textContent = `${a.nome || a.email} ainda não criou a conta — peça pra ele entrar no site com o e-mail ${a.email} antes de agendar pelo plano.`;
    }

    // Com conta, o banco puxa nome/celular sozinho — só mostra pra conferência.
    this.campoCliente.hidden = !!a.tem_conta;
    this.campoCelular.hidden = !!a.tem_conta;
    this.nomeInput.required = !a.tem_conta;
    this.celularInput.required = !a.tem_conta;
    if (a.tem_conta) {
      this.nomeInput.value = a.nome || a.email;
      this.nomeInput.readOnly = true;
    } else {
      this.nomeInput.readOnly = false;
    }

    this.recarregarHorarios();
  },

  /** Ids dos serviços avulsos marcados (o cliente pode escolher mais de um —
   * a duração e o valor final somam todos eles). */
  servicosSelecionados() {
    return $$('input[type=checkbox]:checked', this.servico).map((el) => el.value);
  },

  /** Duração de referência do momento: soma dos serviços avulsos marcados,
   * ou o tempo do plano do assinante (respeitando o tempo combinado com ele). */
  duracaoAtualMin() {
    const a = this.assinanteAtual();
    if (a) return a.duracao_min ?? a.duracao_padrao;
    const ids = this.servicosSelecionados();
    if (!ids.length) return undefined;
    return this.servicos.filter((s) => ids.includes(s.id)).reduce((soma, s) => soma + s.duracao_min, 0);
  },

  /** Horários livres para o serviço (ou plano) escolhido — mesma regra da
   * tela do cliente (js/slots.js), então o barbeiro vê a agenda como ela é.
   * Para qualquer coisa fora dessa grade existe o botão Livre. */
  async recarregarHorarios() {
    this.limparLivre();
    this.horario.innerHTML = '<option>Carregando…</option>';

    const duracaoMin = this.duracaoAtualMin();
    const barbeiroId = $('#agenda-barbeiro').value;
    const agenda = await agendaDoDia(barbeiroId, this.data.value);
    this.janelas = agenda ? janelasDe(agenda) : [];

    if (!duracaoMin) { this.horario.innerHTML = '<option value="">Escolha um serviço</option>'; return; }

    // Mesmas entradas da tela do cliente (expediente inteiro + ocupações). Antes
    // cada janela livre virava um "expediente" e a grade de 30min partia do fim
    // do compromisso anterior (14:35, 15:05, 15:35…), sumindo com o 16:00 livre.
    const candidatos = agenda ? [agenda] : [];
    const duracoes = this.servicos.map((s) => s.duracao_min);
    const contagem = new Map();
    duracoes.forEach((d) => contagem.set(d, (contagem.get(d) || 0) + 1));
    const tipicaMs = contagem.size ? [...contagem.entries()].reduce((a, b) => (b[1] > a[1] ? b : a))[0] * 60000 : 0;

    const inicios = candidatos.flatMap((c) => calcularSlotsLivres([c], {
      duracaoMs: duracaoMin * 60000,
      agora: 0, // o barbeiro encaixa na hora; antecedência é regra do cliente
      duracaoTipicaMs: tipicaMs,
      passoMs: PASSO_MINUTOS_ADMIN * 60000,
    })).sort((a, b) => a - b);

    this.horario.innerHTML = inicios.length
      ? inicios.map((t) => `<option value="${t}">${soHora(t)}</option>`).join('')
      : '<option value="">Sem encaixe neste dia — use o Livre</option>';
  },

  async abrirLivre() {
    if (!this.janelas.length) return this.mostrarErro('Não há intervalo livre neste dia.');
    this.selectLivre.innerHTML = this.janelas
      .map((j, i) => `<option value="${i}">${soHora(j.inicio)} - ${soHora(j.fim)}</option>`).join('');
    this.faixaLivre.definirJanela(this.janelas[0]);
    this.modalLivre.hidden = false;
    travarRolagem();
  },

  confirmarLivre(evento) {
    evento.preventDefault();
    this.livre = this.faixaLivre.ler();
    this.modalLivre.hidden = true;
    destravarRolagem();
    this.aviso.hidden = false;
    this.aviso.textContent = `Modo livre: ${soHora(this.livre.inicio)} às ${soHora(this.livre.fim)}.`;
    this.horario.disabled = true;
  },

  async salvar(evento) {
    evento.preventDefault();
    this.erro.hidden = true;

    const assinante = this.assinanteAtual();
    if (assinante && !assinante.tem_conta) {
      return this.mostrarErro('Esse cliente ainda não criou a conta — não dá pra agendar pelo plano até lá.');
    }

    const nome = this.nomeInput.value.trim();
    const celular = this.celularInput.value.trim();
    if (!nome) return this.mostrarErro('Informe o nome do cliente.');
    // Sem assinante com conta vinculada, o banco exige celular também (é o
    // que o botão de WhatsApp no card do agendamento usa depois) — sem isso
    // o agendamento seria recusado com um erro sem explicação nenhuma.
    if (!assinante && !celular) return this.mostrarErro('Informe o celular do cliente.');
    const servicoIds = this.servicosSelecionados();
    if (!assinante && !servicoIds.length) return this.mostrarErro('Escolha ao menos um serviço.');

    // No modo livre o fim vem da barra; senão, é a duração dos serviços/plano.
    const inicio = this.livre ? this.livre.inicio : new Date(+this.horario.value);
    if (!this.livre && !this.horario.value) return this.mostrarErro('Escolha um horário ou use o Livre.');

    const { error } = await sb.rpc('admin_criar_agendamento', {
      p_barbeiro: $('#agenda-barbeiro').value,
      p_servico_ids: assinante ? [] : servicoIds,
      p_inicio: inicio.toISOString(),
      p_nome: nome || null,
      p_celular: celular || null,
      p_fim: this.livre ? this.livre.fim.toISOString() : null,
      p_assinatura_id: assinante ? assinante.id : null,
    });
    if (error) return this.mostrarErro(error.message || 'Não foi possível agendar.');

    this.fechar();
    feedback(`${nome} agendado para ${soHora(inicio)}.`);
    Agenda.dia = this.data.value;
    Agenda.carregar();
  },

  mostrarErro(texto) {
    this.erro.textContent = texto;
    this.erro.hidden = false;
  },
};

/* ============================================================
   NOTIFICAÇÕES — avisa o Daniel no celular quando alguém agenda
   ------------------------------------------------------------
   Chave pública do VAPID: é feita pra ser pública (o navegador usa ela pra
   validar quem pode mandar push pra essa inscrição) — mesma lógica da chave
   do Supabase já exposta em js/supabase.js. A privada mora só no banco,
   numa tabela que só a Edge Function enxerga.
============================================================ */
const VAPID_PUBLIC_KEY = 'BMl7n26L7xKI89wfvGKjLSbu66hFdXYMk0KQ9v1BPyHQHcpcaAhj1Zrf0G3PhjWJevKnUZl7G8dleD1RGuJF7tQ';

function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const bruto = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...bruto].map((c) => c.charCodeAt(0)));
}

const Notificacoes = {
  async init() {
    $('#botao-notificacoes')?.addEventListener('click', () => this.alternar());
    if ('serviceWorker' in navigator) {
      try { await navigator.serviceWorker.register('sw.js'); } catch { /* sem suporte — o clique no botão explica o motivo */ }
    }
    this.atualizarBotao();
  },

  suportado() {
    return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  },

  /** No iPhone a API de notificação só existe depois de abrir o site pelo
   * ícone da Tela de Início (modo instalado) — dentro do Safari comum ela
   * nem aparece, então suportado() sozinho não avisa o motivo real. */
  precisaInstalar() {
    const iOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const instalado = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    return iOS && !instalado;
  },

  async atualizarBotao() {
    const botao = $('#botao-notificacoes');
    if (!botao || !this.suportado()) return;
    const registro = await navigator.serviceWorker.ready.catch(() => null);
    const inscricao = registro ? await registro.pushManager.getSubscription() : null;
    // O ícone mostra a AÇÃO do clique, não o estado: ativas → sino cortado
    // (clicar desativa); inativas → sino normal (clicar ativa).
    botao.textContent = inscricao ? '🔕' : '🔔';
    const rotulo = inscricao ? 'Desativar notificações de novos agendamentos' : 'Ativar notificações de novos agendamentos';
    botao.title = rotulo;
    botao.setAttribute('aria-label', rotulo);
    botao.classList.toggle('botao--ativo', !!inscricao);
  },

  async alternar() {
    if (this.precisaInstalar()) {
      return feedback('No iPhone: toque em Compartilhar → "Adicionar à Tela de Início" e abra o painel por esse ícone — só assim dá pra ativar notificação.', 'erro');
    }
    if (!this.suportado()) {
      return feedback('Este navegador não aceita notificações.', 'erro');
    }

    const registro = await navigator.serviceWorker.ready;
    const atual = await registro.pushManager.getSubscription();

    if (atual) {
      await atual.unsubscribe();
      await sb.from('push_subscriptions').delete().eq('endpoint', atual.endpoint);
      feedback('Notificações desativadas.');
      return this.atualizarBotao();
    }

    const permissao = await Notification.requestPermission();
    if (permissao !== 'granted') {
      return feedback('Permissão negada. Se mudar de ideia, ative nas configurações do navegador.', 'erro');
    }

    let inscricao;
    try {
      inscricao = await registro.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    } catch {
      return feedback('Não foi possível ativar as notificações. Tente de novo.', 'erro');
    }

    const json = inscricao.toJSON();
    const { error } = await sb.from('push_subscriptions').upsert({
      usuario_id: Estado.sessao.user.id,
      barbearia_id: BARBEARIA_ID,
      endpoint: json.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
    }, { onConflict: 'usuario_id,endpoint' });

    if (error) {
      await inscricao.unsubscribe();
      return feedback('Não foi possível salvar a inscrição. Tente de novo.', 'erro');
    }

    feedback('Notificações ativadas — você vai ser avisado quando alguém agendar.');
    this.atualizarBotao();
  },
};

document.addEventListener('DOMContentLoaded', () => {
  $('#ano-atual').textContent = new Date().getFullYear();
  AbasAdmin.init();
  MenuPainel.init();
  Agenda.init();
  FecharAgenda.init();
  NovoAgendamento.init();
  Relatorios.init();
  Servicos.init();
  Assinantes.init();
  Barbeiros.init();
  Horarios.init();
  HorariosEspeciais.init();
  Ausencias.init();
  Notificacoes.init();
  AuthAdmin.init();

  // Dropdowns estilizados em todos os seletores do painel
  ['#agenda-barbeiro', '#horarios-barbeiro', '#relatorios-barbeiro', '#ausencias-barbeiro', '#assinante-plano',
   '#fechar-janela', '#novo-assinante', '#novo-horario', '#livre-janela']
    .forEach((sel) => { const el = $(sel); if (el) estilizarSelect(el); });
});
