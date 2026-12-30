/**
 * PalpiteArena — Controlador Front-end com 2 Comportamentos (Cliente vs. Administrador)
 * e Função Desafio X1 (Apostas entre Perfis de Usuário com Retenção e Comissão de 5%).
 */

const CHAVE_SESSAO = 'palpitearena_sessao';
const URL_THESPORTSDB_DIA = 'https://www.thesportsdb.com/api/v1/json/123/eventsday.php';
const LIMITE_MURAL_PARTIDAS = 9;

// Detecta se está servido pela própria API (:8080 ou nuvem Render) ou aberto via Live Server / arquivo local
// Endereço da API: detectado automaticamente (mesma origem, localhost:8080 ou 127.0.0.1:8080)
let API_BASE_URL = window.location.protocol === 'file:' ? 'http://localhost:8080' : '';
let appInicializado = false;

async function sondarApi(base) {
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), 3000);
  try {
    const resposta = await fetch(`${base}/q/health/live`, {
      signal: controlador.signal,
      headers: { Accept: 'application/json' },
    });
    if (!resposta.ok) return false;
    const corpo = await resposta.json();
    return Boolean(corpo && corpo.status === 'UP');
  } catch {
    return false;
  } finally {
    clearTimeout(temporizador);
  }
}

async function detectarBaseApi() {
  const ehHttp = window.location.protocol.startsWith('http');
  const candidatos = [API_BASE_URL];
  if (ehHttp) candidatos.push('');
  candidatos.push('http://localhost:8080', 'http://127.0.0.1:8080');
  for (const candidato of [...new Set(candidatos)]) {
    if (await sondarApi(candidato)) {
      API_BASE_URL = candidato;
      return true;
    }
  }
  return false;
}

const ESCUDO_PADRAO =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><path fill='%231e293b' stroke='%2310b981' stroke-width='3' d='M32 6L10 14v18c0 14 9.4 23.6 22 26 12.6-2.4 22-12 22-26V14L32 6z'/><text x='32' y='39' font-size='20' text-anchor='middle' fill='%23f8fafc' font-family='sans-serif' font-weight='bold'>⚽</text></svg>";

let partidasExternasCache = [];
let partidasArenaCache = [];
let desafiosCache = [];
let usuarioLogadoDados = null;
let apiOnline = false;
const convitesDesafioNotificadosIds = new Set();
const convitesBolaoNotificadosIds = new Set();

/* ==========================================================================
   1. SESSÃO JWT, MODO DE EXIBIÇÃO (CLIENTE vs. ADMIN) E CLIENTE HTTP
   ========================================================================== */

function obterSessao() {
  try {
    const bruto = localStorage.getItem(CHAVE_SESSAO);
    return bruto ? JSON.parse(bruto) : null;
  } catch {
    return null;
  }
}

function ehAdmin() {
  const sessao = obterSessao();
  if (!sessao || !sessao.token) return false;
  const email = (sessao.email || '').trim().toLowerCase();
  return sessao.papel === 'ADMIN' || email === 'admin@arenapro.com' || email.startsWith('admin@');
}

function salvarSessao(dadosLogin) {
  convitesDesafioNotificadosIds.clear();
  convitesBolaoNotificadosIds.clear();
  if (!dadosLogin) {
    localStorage.removeItem(CHAVE_SESSAO);
    usuarioLogadoDados = null;
  } else {
    localStorage.setItem(CHAVE_SESSAO, JSON.stringify(dadosLogin));
  }
  aplicarModoVisual();
  atualizarCabecalhoUsuario();
}

/**
 * Alterna o comportamento da página entre:
 * - "admin"     (admin@arenapro.com)
 * - "cliente"   (demais usuários logados, ex.: antonionnecp7@gmail.com)
 * - "visitante" (não logado)
 */
function aplicarModoVisual() {
  const sessao = obterSessao();
  if (!sessao || !sessao.token) {
    document.body.dataset.modo = 'visitante';
    return;
  }
  if (ehAdmin()) {
    document.body.dataset.modo = 'admin';
  } else {
    document.body.dataset.modo = 'cliente';
  }
}

async function requisicaoApi(caminho, opcoes = {}) {
  const sessao = obterSessao();
  const cabecalhos = {
    Accept: 'application/json',
    ...(opcoes.body ? { 'Content-Type': 'application/json' } : {}),
    ...(sessao && sessao.token ? { Authorization: `Bearer ${sessao.token}` } : {}),
    ...(opcoes.headers || {}),
  };

  let resposta;
  try {
    resposta = await fetch(`${API_BASE_URL}${caminho}`, {
      ...opcoes,
      headers: cabecalhos,
    });
  } catch {
    throw new Error(
      'Não foi possível conectar à API. Verifique se o sistema está ligado (docker compose up -d) e abra http://localhost:8080'
    );
  }

  if (resposta.status === 204) {
    return null;
  }

  const texto = await resposta.text();
  let corpo = null;
  if (texto) {
    try {
      corpo = JSON.parse(texto);
    } catch {
      corpo = { detail: texto };
    }
  }

  if (!resposta.ok) {
    throw extrairErroProblemDetails(corpo, resposta.status);
  }

  return corpo;
}

function erroComStatus(mensagem, statusHttp) {
  const erro = new Error(mensagem);
  erro.status = statusHttp;
  return erro;
}

function extrairErroProblemDetails(problema, statusHttp) {
  if (!problema || typeof problema !== 'object') {
    return erroComStatus(`Erro HTTP ${statusHttp} ao comunicar com a API.`, statusHttp);
  }
  if (Array.isArray(problema.errors) && problema.errors.length > 0) {
    const detalhesCampos = problema.errors
      .map((e) => `${e.campo}: ${e.mensagem}`)
      .join(' | ');
    return erroComStatus(`${problema.title || 'Dados inválidos'} — ${detalhesCampos}`, statusHttp);
  }
  const mensagem = problema.detail || problema.title || `Erro HTTP ${statusHttp}`;
  return erroComStatus(mensagem, statusHttp);
}

function mostrarToast(mensagem, tipo = 'sucesso', duracaoMs = 8000) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${tipo}`;
  toast.textContent = mensagem;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('toast-saindo');
    setTimeout(() => toast.remove(), 300);
  }, duracaoMs);
}

function formatarMoeda(valor) {
  const num = Number(valor || 0);
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function traduzirOpcaoDesafio(opcao, partida = null) {
  const nomeCasa = partida?.timeCasa?.nome || 'Time Mandante';
  const nomeFora = partida?.timeFora?.nome || 'Time Visitante';
  if (opcao === 'MANDANTE') return `🏠 Vitória ${nomeCasa}`;
  if (opcao === 'VISITANTE') return `✈️ Vitória ${nomeFora}`;
  if (opcao === 'EMPATE') return '🤝 Empate';
  return 'Aguardando escolha';
}

function selecionarAba(idAba) {
  // Impede cliente normal de abrir a aba admin
  if (idAba === 'admin' && !ehAdmin()) {
    idAba = 'partidas';
  }

  document.querySelectorAll('.aba-conteudo').forEach((secao) => {
    secao.classList.toggle('ativa', secao.id === `aba-${idAba}`);
  });
  document.querySelectorAll('.aba-btn').forEach((botao) => {
    botao.classList.toggle('ativa', botao.dataset.aba === idAba);
  });

  if (idAba === 'palpites') {
    desativarModoSelecaoBolao(false);
    carregarMinhasApostas();
  } else if (idAba === 'boloes') {
    desativarModoSelecaoBolao(false);
    carregarMeusBoloes();
  } else if (idAba === 'ranking') {
    desativarModoSelecaoBolao(false);
    carregarRanking();
  } else if (idAba === 'admin') {
    desativarModoSelecaoBolao(false);
    carregarPainelAdmin();
  } else if (idAba === 'partidas' && apiOnline) {
    carregarPartidasArena();
    carregarConvitesPendentes();
  }
}

/* ==========================================================================
   2. SAÚDE DA API, CARTEIRA NO TOPO E AUTENTICAÇÃO JWT
   ========================================================================== */

async function verificarStatusApi() {
  const indicador = document.getElementById('status-api');
  const estavaOnline = apiOnline;
  const online = await detectarBaseApi();
  apiOnline = online;

  if (indicador) {
    indicador.textContent = online ? '● API Online' : '● API Offline';
    indicador.className = online ? 'badge badge-online apenas-admin' : 'badge badge-offline apenas-admin';
  }

  // Quando a API volta a responder depois de ter ficado fora do ar, recarrega os dados automaticamente
  if (online && !estavaOnline && appInicializado) {
    await carregarDadosIniciais(true);
  }
  return online;
}

function chaveConfronto(casa, fora) {
  const norm = (t) => String(t || '').trim().toLowerCase();
  return `${norm(casa)}|${norm(fora)}`;
}

async function carregarDadosIniciais(online) {
  if (!online) {
    await carregarPartidasArena();
    return;
  }
  await sincronizarDadosUsuarioLogado();
  await importarTodasPartidasExternas(true);
  await carregarPartidasArena();
  await carregarConvitesPendentes();
}

async function sincronizarDadosUsuarioLogado() {
  const sessao = obterSessao();
  const containerCarteira = document.getElementById('info-carteira-topo');
  if (!sessao || !sessao.usuarioId) {
    if (containerCarteira) containerCarteira.innerHTML = '';
    return null;
  }

  try {
    const usuario = await requisicaoApi(`/usuarios/${sessao.usuarioId}`);
    usuarioLogadoDados = usuario;

    if (containerCarteira) {
      if (ehAdmin()) {
        const carteiraCasa = await requisicaoApi('/desafios/carteira-casa');
        containerCarteira.innerHTML = `
          <span class="badge badge-online" title="Comissões de 5% acumuladas pela plataforma">
            🏦 Carteira Casa: ${formatarMoeda(carteiraCasa?.saldoTotal || 0)}
          </span>
        `;
      } else {
        containerCarteira.innerHTML = `
          <span class="badge badge-online" title="Saldo disponível para desafiar ou aceitar apostas">
            💰 Saldo: ${formatarMoeda(usuario.saldo)}
          </span>
          <span class="badge badge-aviso" title="Saldo retido em apostas pendentes ou em andamento">
            🔒 Retido: ${formatarMoeda(usuario.saldoRetido)}
          </span>
        `;
      }
    }
    return usuario;
  } catch (erro) {
    // Só encerra a sessão se o usuário realmente não existir mais no banco (404).
    // Falhas de rede ou erros temporários da API NÃO derrubam o login.
    if (erro && erro.status === 404) {
      salvarSessao(null);
    }
    return null;
  }
}

function alternarVisaoAuth(modo = 'login') {
  const blocoLogin = document.getElementById('bloco-auth-login');
  const blocoCadastro = document.getElementById('bloco-auth-cadastro');
  if (!blocoLogin || !blocoCadastro) return;
  if (modo === 'cadastro') {
    blocoLogin.classList.add('oculto');
    blocoCadastro.classList.remove('oculto');
  } else {
    blocoCadastro.classList.add('oculto');
    blocoLogin.classList.remove('oculto');
  }
}

function atualizarCabecalhoUsuario() {
  aplicarModoVisual();
  const container = document.getElementById('info-usuario-topo');
  if (!container) return;

  const sessao = obterSessao();
  if (!sessao || !sessao.token) {
    container.innerHTML = `
      <button type="button" id="btn-topo-entrar" class="btn btn-primario btn-pequeno">
        🔐 Entrar / Cadastrar
      </button>
    `;
    document.getElementById('btn-topo-entrar')?.addEventListener('click', () => {
      alternarVisaoAuth('login');
      selecionarAba('auth');
    });
    const carteira = document.getElementById('info-carteira-topo');
    if (carteira) carteira.innerHTML = '';
    return;
  }

  const admin = ehAdmin();
  const rotuloPerfil = admin ? 'ADMIN' : 'CLIENTE';
  const classePapel = admin ? 'badge-info' : 'badge-online';

  container.innerHTML = `
    <span class="badge ${classePapel}">
      ${admin ? '🛡️' : '👤'} ${escaparHtml(sessao.nome)} (${rotuloPerfil})
    </span>
    <button id="btn-sair" class="btn btn-secundario btn-pequeno" type="button">Sair</button>
  `;

  document.getElementById('btn-sair')?.addEventListener('click', () => {
    salvarSessao(null);
    document.getElementById('secao-convites-pendentes')?.classList.add('oculto');
    mostrarToast('Sessão encerrada com sucesso.');
    selecionarAba('auth');
  });

  if (apiOnline) {
    sincronizarDadosUsuarioLogado();
  }
}

async function realizarLogin(evento) {
  evento.preventDefault();
  const email = document.getElementById('login-email').value.trim();
  const senha = document.getElementById('login-senha').value;

  if (!(await verificarStatusApi())) {
    mostrarToast('A API está desligada. Suba o sistema (docker compose up -d) e abra http://localhost:8080', 'erro');
    return;
  }

  try {
    const resposta = await requisicaoApi('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, senha }),
    });
    salvarSessao(resposta);
    await sincronizarDadosUsuarioLogado();
    await carregarPartidasArena();
    await carregarConvitesPendentes();

    if (ehAdmin()) {
      mostrarToast(`Bem-vindo, Administrador (${resposta.nome})! Painel Admin e Carteira Casa liberados.`);
      selecionarAba('admin');
    } else {
      mostrarToast(`Bem-vindo(a), ${resposta.nome}! Escolha uma das 9 partidas no Mural para desafiar outro usuário.`);
      selecionarAba('partidas');
    }
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
}

async function realizarCadastro(evento) {
  evento.preventDefault();
  const nome = document.getElementById('cad-nome').value.trim();
  const email = document.getElementById('cad-email').value.trim();
  const senha = document.getElementById('cad-senha').value;

  if (!(await verificarStatusApi())) {
    mostrarToast('A API está desligada. Suba o sistema (docker compose up -d) e abra http://localhost:8080', 'erro');
    return;
  }

  try {
    await requisicaoApi('/usuarios', {
      method: 'POST',
      body: JSON.stringify({ nome, email, senha }),
    });
    const loginAuto = await requisicaoApi('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, senha }),
    });
    salvarSessao(loginAuto);
    await sincronizarDadosUsuarioLogado();
    await carregarPartidasArena();
    await carregarConvitesPendentes();
    mostrarToast(`Conta criada com sucesso! Logado como ${loginAuto.nome}.`);
    document.getElementById('form-cadastro').reset();
    selecionarAba(ehAdmin() ? 'admin' : 'partidas');
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
}

/* ==========================================================================
   3. BUSCA DE 9 PARTIDAS NA API EXTERNA (TheSportsDB) E MURAL DE PARTIDAS
   ========================================================================== */

function obterDataLocalFormatada(diasOffset = 0) {
  const data = new Date();
  data.setDate(data.getDate() + diasOffset);
  const ano = data.getFullYear();
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const dia = String(data.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

function preencherDatasHojeEAmanha() {
  const inputHoje = document.getElementById('filtro-data-hoje');
  const inputAmanha = document.getElementById('filtro-data-amanha');
  const hoje = obterDataLocalFormatada(0);
  const amanha = obterDataLocalFormatada(1);

  if (inputHoje) inputHoje.value = hoje;
  if (inputAmanha) inputAmanha.value = amanha;
  return { hoje, amanha };
}

// Catálogo completo das 15 competições disponíveis para seleção no Painel Admin (mínimo 1, máximo 4 ativas no Mural)
// A temporada e as rodadas atuais são descobertas automaticamente via TheSportsDB (eventsnextleague/eventspastleague)
const CATALOGO_COMPETICOES_MURAL = [
  { id: '4351', nome: 'Brasileirão Série A', temporada: '2026' },
  { id: '4404', nome: 'Brasileirão Série B', temporada: '2026' },
  { id: '4328', nome: 'Campeonato Inglês (Premier League)', temporada: '2026-2027' },
  { id: '4335', nome: 'Campeonato Espanhol (La Liga)', temporada: '2026-2027' },
  { id: '4725', nome: 'Copa do Brasil', temporada: '2026' },
  { id: '5118', nome: 'Copa do Nordeste', temporada: '2026' },
  { id: '4480', nome: 'Champions League', temporada: '2026-2027' },
  { id: '4481', nome: 'Europa League', temporada: '2026-2027' },
  { id: '4759', nome: 'Campeonato Paulista', temporada: '2026' },
  { id: '4760', nome: 'Campeonato Carioca', temporada: '2026' },
  { id: '5770', nome: 'Campeonato Potiguar', temporada: '2026' },
  { id: '4501', nome: 'Copa Libertadores', temporada: '2026' },
  { id: '4724', nome: 'Copa Sul-Americana', temporada: '2026' },
  { id: '4331', nome: 'German Bundesliga', temporada: '2026-2027' },
  { id: '4334', nome: 'Campeonato Francês (Ligue 1)', temporada: '2026-2027' },
];

const CHAVE_STORAGE_COMPETICOES_MURAL = 'palpitearena_competicoes_mural_v1';
const CHAVE_CACHE_RODADAS_MURAL = 'palpitearena_grade_4campeonatos_v3';
const PADRAO_IDS_COMPETICOES_MURAL = ['4351', '4404', '4328', '4335'];

let idsCompeticoesAtivasMural = [...PADRAO_IDS_COMPETICOES_MURAL];
let rascunhoIdsCompeticoesAdmin = [...PADRAO_IDS_COMPETICOES_MURAL];

async function buscarTodasPaginasApi(caminhoBase, tamanhoPagina = 100, maxPaginas = 20) {
  const todos = [];
  const separador = caminhoBase.includes('?') ? '&' : '?';
  for (let pagina = 0; pagina < maxPaginas; pagina++) {
    const lote = await requisicaoApi(`${caminhoBase}${separador}pagina=${pagina}&tamanho=${tamanhoPagina}`);
    if (!Array.isArray(lote) || lote.length === 0) break;
    todos.push(...lote);
    if (lote.length < tamanhoPagina) break;
  }
  return todos;
}

function validarIdsCompeticoesMural(listaIds) {
  if (!Array.isArray(listaIds)) return [];
  const idsValidosCatalogo = new Set(CATALOGO_COMPETICOES_MURAL.map((c) => c.id));
  const unicos = [];
  listaIds.forEach((item) => {
    const codigo = String(item || '').trim();
    if (idsValidosCatalogo.has(codigo) && !unicos.includes(codigo) && unicos.length < 4) {
      unicos.push(codigo);
    }
  });
  return unicos;
}

async function carregarCompeticoesAtivasMural() {
  try {
    const resp = await requisicaoApi('/partidas/competicoes-mural');
    const listaBruta = Array.isArray(resp) ? resp : resp?.competicoesIds;
    const validadosApi = validarIdsCompeticoesMural(listaBruta);
    if (validadosApi.length >= 1 && validadosApi.length <= 4) {
      idsCompeticoesAtivasMural = validadosApi;
      localStorage.setItem(CHAVE_STORAGE_COMPETICOES_MURAL, JSON.stringify(validadosApi));
      return idsCompeticoesAtivasMural;
    }
  } catch {
    // Fallback para localStorage caso a rota ainda não esteja acessível
  }

  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE_STORAGE_COMPETICOES_MURAL) || 'null');
    const validadosLocal = validarIdsCompeticoesMural(salvo);
    if (validadosLocal.length >= 1 && validadosLocal.length <= 4) {
      idsCompeticoesAtivasMural = validadosLocal;
      return idsCompeticoesAtivasMural;
    }
  } catch {
    // Ignora erro de parse
  }

  idsCompeticoesAtivasMural = [...PADRAO_IDS_COMPETICOES_MURAL];
  return idsCompeticoesAtivasMural;
}

function obterCompeticoesAtivasMural() {
  const selecionadas = idsCompeticoesAtivasMural
    .map((id, idx) => {
      const item = CATALOGO_COMPETICOES_MURAL.find((c) => c.id === id);
      return item ? { ...item, ordemLiga: idx + 1 } : null;
    })
    .filter(Boolean);

  if (selecionadas.length === 0) {
    return PADRAO_IDS_COMPETICOES_MURAL.map((id, idx) => {
      const item = CATALOGO_COMPETICOES_MURAL.find((c) => c.id === id);
      return { ...item, ordemLiga: idx + 1 };
    });
  }
  return selecionadas;
}

const TIMES_FORA_4_CAMPEONATOS = new Set([
  'samgurali tskhaltubo',
  'torpedo kutaisi',
  'rustavi',
  'meshakhte tkibuli',
  'aragvi dusheti',
  'merani martvili',
  'gareji',
  'samtredia',
  'dinamo batumi',
  'dila gori',
  'buxoro',
  "mash'al mubarek",
  'bodø/glimt',
  'kfum-kameratene oslo',
  'rosenborg',
  'molde',
  'colo-colo',
  'deportes la serena',
]);

let paginaAtualMural = 1;

function extrairDiaLocalYYYYMMDD(dataIso) {
  if (!dataIso) return '';
  const str = String(dataIso).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return '';
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

/**
 * Ordem de prioridade dos 6 dias no Mural (exemplo se hoje é dia 27):
 * 1º: dia atual (27) | 2º: +1 (28) | 3º: +2 (29) | 4º: +3 (30) | 5º: -1 (26) | 6º: -2 (25)
 * Devolve 99 se estiver fora da faixa de 6 dias.
 */
function obterPrioridadeDiaMural(dataIso) {
  const dia = extrairDiaLocalYYYYMMDD(dataIso);
  if (!dia) return 99;
  if (dia === obterDataLocalFormatada(0)) return 1;
  if (dia === obterDataLocalFormatada(1)) return 2;
  if (dia === obterDataLocalFormatada(2)) return 3;
  if (dia === obterDataLocalFormatada(3)) return 4;
  if (dia === obterDataLocalFormatada(-1)) return 5;
  if (dia === obterDataLocalFormatada(-2)) return 6;
  return 99;
}

function esperarMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function diferencaDiasYYYYMMDD(diaAlvo, diaBase) {
  if (!diaAlvo || !diaBase) return 9999;
  const tAlvo = Date.parse(`${diaAlvo.slice(0, 10)}T12:00:00Z`);
  const tBase = Date.parse(`${diaBase.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(tAlvo) || Number.isNaN(tBase)) return 9999;
  return Math.round((tAlvo - tBase) / (24 * 60 * 60 * 1000));
}

async function buscarJsonTheSportsDB(url, tentativas = 2) {
  for (let i = 0; i < tentativas; i++) {
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        return await resp.json();
      }
      if ((resp.status === 429 || resp.status === 503) && i + 1 < tentativas) {
        await esperarMs(1500);
        continue;
      }
      return null;
    } catch {
      if (i + 1 < tentativas) {
        await esperarMs(1200);
        continue;
      }
      return null;
    }
  }
  return null;
}

async function buscarRodadaCampeonatoTheSportsDB(idLiga, rodada, temporada) {
  const url = `https://www.thesportsdb.com/api/v1/json/123/eventsround.php?id=${encodeURIComponent(idLiga)}&r=${encodeURIComponent(rodada)}&s=${encodeURIComponent(temporada)}`;
  const dados = await buscarJsonTheSportsDB(url, 2);
  return Array.isArray(dados?.events) ? dados.events : [];
}

async function descobrirEventosDinamicosLiga(camp, hojeRef) {
  const [dadosNext, dadosPast] = await Promise.all([
    buscarJsonTheSportsDB(`https://www.thesportsdb.com/api/v1/json/123/eventsnextleague.php?id=${encodeURIComponent(camp.id)}`, 2),
    buscarJsonTheSportsDB(`https://www.thesportsdb.com/api/v1/json/123/eventspastleague.php?id=${encodeURIComponent(camp.id)}`, 2),
  ]);

  const listaNext = Array.isArray(dadosNext?.events) ? dadosNext.events : [];
  const listaPast = Array.isArray(dadosPast?.events) ? dadosPast.events : [];
  const eventosColetados = [...listaNext, ...listaPast];

  // Descobre apenas as (temporada, rodada) que realmente estão próximas da janela de 6 dias (hoje-2 até hoje+3)
  const paresRodadas = new Map();
  const adicionarPar = (temporada, rodada) => {
    const tempLimpa = String(temporada || camp.temporada || '').trim();
    const numRodada = Number(rodada);
    if (!tempLimpa || Number.isNaN(numRodada) || numRodada < 0) return;
    const chave = `${tempLimpa}|${numRodada}`;
    if (!paresRodadas.has(chave)) {
      paresRodadas.set(chave, { temporada: tempLimpa, rodada: numRodada });
    }
  };

  listaNext.forEach((ev) => {
    if (!ev?.dateEvent) return;
    const diff = diferencaDiasYYYYMMDD(ev.dateEvent, hojeRef);
    if (diff >= -4 && diff <= 6) {
      const temp = ev.strSeason || camp.temporada;
      const r = Number(ev.intRound);
      if (!Number.isNaN(r) && r >= 0) {
        adicionarPar(temp, r);
        // Se o próximo jogo é nos próximos 2 dias, a rodada seguinte também pode cair em +2/+3 dias
        if (diff <= 2 && r > 0) {
          adicionarPar(temp, r + 1);
        }
      }
    }
  });

  listaPast.forEach((ev) => {
    if (!ev?.dateEvent) return;
    const diff = diferencaDiasYYYYMMDD(ev.dateEvent, hojeRef);
    if (diff >= -5 && diff <= 2) {
      const temp = ev.strSeason || camp.temporada;
      const r = Number(ev.intRound);
      if (!Number.isNaN(r) && r >= 0) {
        adicionarPar(temp, r);
        // Se o último jogo passado foi ontem/hoje, pode haver jogo de anteontem (-2) na rodada anterior
        if (diff >= -2 && r > 1) {
          adicionarPar(temp, r - 1);
        }
      }
    }
  });

  for (const par of paresRodadas.values()) {
    await esperarMs(180);
    const listaRodada = await buscarRodadaCampeonatoTheSportsDB(camp.id, par.rodada, par.temporada);
    eventosColetados.push(...listaRodada);
  }

  return eventosColetados.map((ev) => ({
    ...ev,
    _ordemLiga: camp.ordemLiga,
    _nomeLiga: camp.nome,
    _idLigaMural: camp.id,
  }));
}

async function buscarEventos4CampeonatosFaixa6Dias() {
  const competicoesAtivas = obterCompeticoesAtivasMural();
  const assinaturaIds = competicoesAtivas.map((c) => c.id).join(',');
  const hojeRef = obterDataLocalFormatada(0);
  try {
    const cacheBruto = sessionStorage.getItem(CHAVE_CACHE_RODADAS_MURAL);
    if (cacheBruto) {
      const cache = JSON.parse(cacheBruto);
      if (
        cache &&
        cache.dataRef === hojeRef &&
        cache.assinaturaIds === assinaturaIds &&
        Date.now() - cache.ts < 10 * 60 * 1000 &&
        Array.isArray(cache.eventos) &&
        cache.eventos.length > 0
      ) {
        return cache.eventos;
      }
    }
  } catch {
    // Ignora erro de sessionStorage
  }

  const todos = [];
  for (let i = 0; i < competicoesAtivas.length; i++) {
    const camp = competicoesAtivas[i];
    const eventosLiga = await descobrirEventosDinamicosLiga(camp, hojeRef);
    todos.push(...eventosLiga);
    if (i + 1 < competicoesAtivas.length) {
      await esperarMs(180);
    }
  }

  // Deduplica por idEvent mantendo apenas eventos cuja data (já convertida para Brasília) esteja na faixa de 6 dias
  const mapaUnicosFaixa = new Map();
  todos.forEach((ev) => {
    if (!ev || !ev.idEvent || !ev.strHomeTeam || !ev.strAwayTeam) return;
    const { dataComparacao } = converterUtcTheSportsDBParaBrasilia(ev);
    if (obterPrioridadeDiaMural(dataComparacao) <= 6) {
      mapaUnicosFaixa.set(ev.idEvent, ev);
    }
  });
  const dentroFaixa6Dias = Array.from(mapaUnicosFaixa.values());

  if (dentroFaixa6Dias.length > 0) {
    try {
      sessionStorage.setItem(
        CHAVE_CACHE_RODADAS_MURAL,
        JSON.stringify({ dataRef: hojeRef, assinaturaIds, ts: Date.now(), eventos: dentroFaixa6Dias })
      );
    } catch {
      // Ignora erro de quota
    }
  }
  return dentroFaixa6Dias;
}

function totalGolsPlacar(placar) {
  if (!placar || typeof placar !== 'string') return -1;
  const partes = placar.trim().toLowerCase().split('x');
  if (partes.length !== 2) return -1;
  const c = Number(partes[0]);
  const f = Number(partes[1]);
  return Number.isNaN(c) || Number.isNaN(f) ? -1 : c + f;
}

async function enriquecerPlacaresTempoRealLookup(eventos) {
  if (!Array.isArray(eventos) || eventos.length === 0) return eventos;
  const agoraMs = Date.now();
  const enriquecidos = [];

  for (let i = 0; i < eventos.length; i++) {
    const ev = eventos[i];
    if (!ev || !ev.idEvent || ev.strStatus === 'FT' || ev.strStatus === 'AOT') {
      enriquecidos.push(ev);
      continue;
    }

    // Só consulta lookupevent.php para jogos cujo horário já iniciou (ou começa nos próximos 15 min)
    // Execução cadenciada para evitar o Error 1015 (rate limit do Cloudflare) na chave gratuita 123
    const { isoLocal } = converterUtcTheSportsDBParaBrasilia(ev);
    const inicioMs = new Date(isoLocal).getTime();
    const jaIniciou = !Number.isNaN(inicioMs) && inicioMs <= agoraMs + 15 * 60 * 1000;
    if (!jaIniciou) {
      enriquecidos.push(ev);
      continue;
    }

    try {
      const dados = await buscarJsonTheSportsDB(
        `https://www.thesportsdb.com/api/v1/json/123/lookupevent.php?id=${encodeURIComponent(ev.idEvent)}`,
        2
      );
      const atualizado = Array.isArray(dados?.events) ? dados.events[0] : null;
      if (!atualizado) {
        enriquecidos.push(ev);
      } else {
        // Nunca deixa um cache atrasado regredir o placar que já tinha mais gols (ex.: 1x0 voltar para 0x0)
        const placarAntes = eventoExternoTemPlacar(ev)
          ? `${String(ev.intHomeScore).trim()}x${String(ev.intAwayScore).trim()}`
          : null;
        const placarNovo = eventoExternoTemPlacar(atualizado)
          ? `${String(atualizado.intHomeScore).trim()}x${String(atualizado.intAwayScore).trim()}`
          : null;
        if (placarAntes && (!placarNovo || totalGolsPlacar(placarNovo) < totalGolsPlacar(placarAntes))) {
          enriquecidos.push({
            ...ev,
            ...atualizado,
            intHomeScore: ev.intHomeScore,
            intAwayScore: ev.intAwayScore,
          });
        } else {
          enriquecidos.push({ ...ev, ...atualizado });
        }
      }
      await esperarMs(180);
    } catch {
      enriquecidos.push(ev);
    }
  }
  return enriquecidos;
}

async function atualizarSomentePlacaresAoVivo() {
  if (!Array.isArray(partidasExternasCache) || partidasExternasCache.length === 0) {
    return carregarPartidasExternasHojeEAmanha();
  }
  partidasExternasCache = await enriquecerPlacaresTempoRealLookup(partidasExternasCache);
  return partidasExternasCache;
}

async function carregarPartidasExternasHojeEAmanha() {
  try {
    const eventosFaixa6Dias = await buscarEventos4CampeonatosFaixa6Dias();

    const mapaAnterior = new Map();
    (partidasExternasCache || []).forEach((ant) => {
      if (ant && ant.idEvent) mapaAnterior.set(ant.idEvent, ant);
    });

    const mapaUnico = new Map();
    eventosFaixa6Dias.forEach((ev) => {
      if (ev && ev.idEvent && ev.strHomeTeam && ev.strAwayTeam) {
        const ant = mapaAnterior.get(ev.idEvent);
        if (ant && eventoExternoTemPlacar(ant)) {
          const pAnt = `${String(ant.intHomeScore).trim()}x${String(ant.intAwayScore).trim()}`;
          const pNovo = eventoExternoTemPlacar(ev)
            ? `${String(ev.intHomeScore).trim()}x${String(ev.intAwayScore).trim()}`
            : null;
          if (!pNovo || totalGolsPlacar(pNovo) < totalGolsPlacar(pAnt)) {
            ev = { ...ev, intHomeScore: ant.intHomeScore, intAwayScore: ant.intAwayScore };
          }
        }
        mapaUnico.set(ev.idEvent, ev);
      }
    });

    const lista = Array.from(mapaUnico.values());
    lista.sort((a, b) => {
      const convA = converterUtcTheSportsDBParaBrasilia(a);
      const convB = converterUtcTheSportsDBParaBrasilia(b);
      const prioA = obterPrioridadeDiaMural(convA.dataComparacao);
      const prioB = obterPrioridadeDiaMural(convB.dataComparacao);
      if (prioA !== prioB) return prioA - prioB;
      const ligaA = a._ordemLiga || 9;
      const ligaB = b._ordemLiga || 9;
      if (ligaA !== ligaB) return ligaA - ligaB;
      return String(convA.isoLocal || '').localeCompare(String(convB.isoLocal || ''));
    });

    // Consulta lookupevent.php apenas nos jogos que já começaram e ainda não fecharam
    const enriquecidos = await enriquecerPlacaresTempoRealLookup(lista);
    partidasExternasCache = enriquecidos;
    return partidasExternasCache;
  } catch {
    return [];
  }
}

function converterUtcTheSportsDBParaBrasilia(ev) {
  const dataStr = (ev.dateEvent || obterDataLocalFormatada(0)).trim();
  const horaStr = (ev.strTime || '16:00:00').trim().slice(0, 8);
  const horaNormalizada = /^\d{2}:\d{2}:\d{2}$/.test(horaStr)
    ? horaStr
    : /^\d{2}:\d{2}$/.test(horaStr)
    ? `${horaStr}:00`
    : '16:00:00';

  const dataUtc = new Date(`${dataStr}T${horaNormalizada}Z`);
  if (Number.isNaN(dataUtc.getTime())) {
    return {
      dataBr: dataStr,
      horaBr: `${horaNormalizada.slice(0, 5)}h`,
      isoLocal: `${dataStr}T${horaNormalizada}`,
      dataComparacao: dataStr,
    };
  }

  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(dataUtc);

  const mapa = {};
  partes.forEach((p) => {
    mapa[p.type] = p.value;
  });

  const dia = mapa.day || '01';
  const mes = mapa.month || '01';
  const ano = mapa.year || '2026';
  const hora = mapa.hour === '24' ? '00' : mapa.hour || '00';
  const minuto = mapa.minute || '00';
  const segundo = mapa.second || '00';

  return {
    dataBr: `${dia}/${mes}/${ano}`,
    horaBr: `${hora}:${minuto}h (BRT)`,
    isoLocal: `${ano}-${mes}-${dia}T${hora}:${minuto}:${segundo}`,
    dataComparacao: `${ano}-${mes}-${dia}`,
  };
}

function renderizarPartidasExternas(eventos, dataHojeReferencia) {
  const container = document.getElementById('lista-partidas-externas');
  if (!container) return;

  if (!eventos || eventos.length === 0) {
    container.innerHTML = `<p class="texto-vazio">Nenhuma partida encontrada na TheSportsDB para as datas selecionadas.</p>`;
    return;
  }

  container.innerHTML = eventos
    .map((ev, indice) => {
      const temPlacar =
        ev.intHomeScore !== null &&
        ev.intHomeScore !== undefined &&
        String(ev.intHomeScore).trim() !== '' &&
        ev.intAwayScore !== null &&
        ev.intAwayScore !== undefined &&
        String(ev.intAwayScore).trim() !== '';

      const placarTexto = temPlacar ? `${ev.intHomeScore} x ${ev.intAwayScore}` : 'VS';
      const { dataBr, horaBr, dataComparacao } = converterUtcTheSportsDBParaBrasilia(ev);
      const ehHoje = dataComparacao === dataHojeReferencia || ev.dateEvent === dataHojeReferencia;
      const rotuloDia = ehHoje ? 'HOJE' : 'AMANHÃ';
      const escudoCasa = ev.strHomeTeamBadge || ESCUDO_PADRAO;
      const escudoFora = ev.strAwayTeamBadge || ESCUDO_PADRAO;

      return `
        <article class="card-partida">
          <div class="card-partida-topo">
            <span class="liga-tag">🏆 ${escaparHtml(ev.strLeague || 'Futebol')}</span>
            <span class="badge badge-info">📅 ${rotuloDia}</span>
          </div>
          <div class="confronto">
            <div class="time-bloco">
              <img src="${escaparHtml(escudoCasa)}" alt="${escaparHtml(ev.strHomeTeam)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
              <span class="nome-time">${escaparHtml(ev.strHomeTeam)}</span>
            </div>
            <div class="placar-central">
              <span class="placar-numero">${escaparHtml(placarTexto)}</span>
              <span class="versus-label">📅 ${escaparHtml(dataBr)}</span>
              <span class="horario-partida">🕒 ${escaparHtml(horaBr)}</span>
            </div>
            <div class="time-bloco">
              <img src="${escaparHtml(escudoFora)}" alt="${escaparHtml(ev.strAwayTeam)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
              <span class="nome-time">${escaparHtml(ev.strAwayTeam)}</span>
            </div>
          </div>
          <div class="card-partida-rodape">
            <button type="button" class="btn btn-secundario btn-bloco btn-importar-unica" data-indice="${indice}">
              ➕ Adicionar ao Mural da Arena
            </button>
          </div>
        </article>
      `;
    })
    .join('');

  container.querySelectorAll('.btn-importar-unica').forEach((botao) => {
    botao.addEventListener('click', async () => {
      const idx = Number(botao.dataset.indice);
      const ev = partidasExternasCache[idx];
      if (!ev) return;
      botao.disabled = true;
      try {
        await importarEventoExternoParaArena(ev);
        mostrarToast(`Partida "${ev.strHomeTeam} x ${ev.strAwayTeam}" sincronizada no Mural!`);
        await carregarPartidasArena();
        botao.textContent = '✅ Sincronizada';
      } catch (erro) {
        mostrarToast(erro.message, 'erro');
        botao.disabled = false;
      }
    });
  });
}

async function garantirTimeNoBanco(nomeTime, escudoUrl, mapaTimesExistentes) {
  const chave = nomeTime.trim().toLowerCase();
  if (mapaTimesExistentes.has(chave)) {
    return mapaTimesExistentes.get(chave);
  }
  const criado = await requisicaoApi('/times', {
    method: 'POST',
    body: JSON.stringify({
      nome: nomeTime.trim(),
      escudoUrl: escudoUrl || null,
    }),
  });
  mapaTimesExistentes.set(chave, criado);
  return criado;
}

function eventoExternoTemPlacar(ev) {
  return (
    ev &&
    ev.intHomeScore !== null &&
    ev.intHomeScore !== undefined &&
    String(ev.intHomeScore).trim() !== '' &&
    ev.intAwayScore !== null &&
    ev.intAwayScore !== undefined &&
    String(ev.intAwayScore).trim() !== ''
  );
}

function eventoExternoJaFinalizado(ev) {
  const temPlacar = eventoExternoTemPlacar(ev);
  const emAndamento = ev.strStatus === '1H' || ev.strStatus === '2H' || ev.strStatus === 'HT' || ev.strStatus === 'LIVE';
  return ev.strStatus === 'FT' || ev.strStatus === 'AOT' || (temPlacar && !emAndamento);
}

function formatarFaseTempoReal(evExterno, horarioJogoMs) {
  const status = String(evExterno?.strStatus || '').trim().toUpperCase();
  const progresso = String(evExterno?.strProgress || '').trim().toUpperCase();

  if (status === 'HT' || progresso === 'HT' || status.includes('HALF')) {
    return 'Intervalo';
  }
  if (status === '1H' || progresso.includes('1H')) {
    return '1º Tempo';
  }
  if (status === '2H' || progresso.includes('2H')) {
    return '2º Tempo';
  }
  const minNum = parseInt(progresso || status, 10);
  if (!Number.isNaN(minNum) && minNum > 0) {
    return minNum <= 45 ? '1º Tempo' : '2º Tempo';
  }
  if (!Number.isNaN(horarioJogoMs)) {
    const decorridoMin = (Date.now() - horarioJogoMs) / 60000;
    if (decorridoMin >= 0 && decorridoMin <= 48) return '1º Tempo';
    if (decorridoMin > 48 && decorridoMin <= 64) return 'Intervalo';
    if (decorridoMin > 64 && decorridoMin <= 130) return '2º Tempo';
  }
  return '';
}

function obterEstadoTempoRealPartida(p) {
  if (!p) return { placarExibicao: 'VS', aoVivo: false, finalizada: false, faseAoVivo: '', nomeLiga: '' };
  const finalizada = p.status === 'FINALIZADA';

  // Verifica se há placar ao vivo mais recente e nome do campeonato vindos da TheSportsDB em cache
  const chave = chaveConfronto(p.timeCasa?.nome, p.timeFora?.nome);
  const evExterno = partidasExternasCache.find(
    (ev) => chaveConfronto(ev.strHomeTeam, ev.strAwayTeam) === chave
  );
  const nomeLiga = evExterno?._nomeLiga || evExterno?.strLeague || '';

  let placarBruto = p.placar && String(p.placar).trim() !== '' ? String(p.placar).trim() : null;
  if (!finalizada && eventoExternoTemPlacar(evExterno)) {
    const placarExt = `${String(evExterno.intHomeScore).trim()}x${String(evExterno.intAwayScore).trim()}`;
    if (!placarBruto || totalGolsPlacar(placarExt) >= totalGolsPlacar(placarBruto)) {
      placarBruto = placarExt;
    }
  }

  const horarioJogoMs = p.data ? new Date(p.data).getTime() : NaN;
  const jaComecouPorHorario = !Number.isNaN(horarioJogoMs) && horarioJogoMs <= Date.now();
  const aoVivo = !finalizada && (Boolean(placarBruto) || jaComecouPorHorario);

  if (!placarBruto && aoVivo) {
    placarBruto = '0x0';
  }

  const faseAoVivo = aoVivo ? formatarFaseTempoReal(evExterno, horarioJogoMs) : '';
  const placarExibicao = placarBruto ? placarBruto.replace('x', ' x ') : 'VS';
  return { placarExibicao, aoVivo, finalizada, placarBruto, faseAoVivo, nomeLiga };
}

async function importarEventoExternoParaArena(ev, cacheContexto = null, somenteAtualizarExistente = false) {
  const timesAtuais = cacheContexto?.times || (await buscarTodasPaginasApi('/times'));
  const partidasAtuais = cacheContexto?.partidas || (await buscarTodasPaginasApi('/partidas'));

  const mapaTimes = cacheContexto?.mapaTimes || new Map();
  if (mapaTimes.size === 0 && Array.isArray(timesAtuais)) {
    timesAtuais.forEach((t) => mapaTimes.set(t.nome.trim().toLowerCase(), t));
  }

  const { isoLocal, dataComparacao } = converterUtcTheSportsDBParaBrasilia(ev);
  const mesmoDiaAproximado = (p) =>
    Math.abs(diferencaDiasYYYYMMDD(extrairDiaLocalYYYYMMDD(p.data), dataComparacao)) <= 7;

  const partidaExistentePorNome = (partidasAtuais || []).find(
    (p) =>
      chaveConfronto(p.timeCasa?.nome, p.timeFora?.nome) === chaveConfronto(ev.strHomeTeam, ev.strAwayTeam) &&
      mesmoDiaAproximado(p)
  );
  if (somenteAtualizarExistente && !partidaExistentePorNome) {
    return null;
  }

  const timeCasa = await garantirTimeNoBanco(ev.strHomeTeam, ev.strHomeTeamBadge, mapaTimes);
  const timeFora = await garantirTimeNoBanco(ev.strAwayTeam, ev.strAwayTeamBadge, mapaTimes);

  const jaFinalizada = eventoExternoJaFinalizado(ev);
  const temPlacarParcialOuFinal = eventoExternoTemPlacar(ev);
  const horarioMs = new Date(isoLocal).getTime();
  const jaIniciouNoRelogio = !Number.isNaN(horarioMs) && horarioMs <= Date.now();

  const placarReal = temPlacarParcialOuFinal
    ? `${String(ev.intHomeScore).trim()}x${String(ev.intAwayScore).trim()}`
    : jaIniciouNoRelogio
    ? '0x0'
    : null;
  const statusReal = jaFinalizada ? 'FINALIZADA' : 'AGENDADA';

  const partidaExistente =
    partidaExistentePorNome ||
    (partidasAtuais || []).find(
      (p) => p.timeCasa?.id === timeCasa.id && p.timeFora?.id === timeFora.id && mesmoDiaAproximado(p)
    );
  if (partidaExistente) {
    const mudouStatus = jaFinalizada && partidaExistente.status !== 'FINALIZADA';
    const placarAvancou =
      placarReal &&
      partidaExistente.placar !== placarReal &&
      partidaExistente.status !== 'FINALIZADA' &&
      (jaFinalizada || totalGolsPlacar(placarReal) >= totalGolsPlacar(partidaExistente.placar));
    if (mudouStatus || placarAvancou) {
      const atualizada = await requisicaoApi(`/partidas/${partidaExistente.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          timeCasaId: timeCasa.id,
          timeForaId: timeFora.id,
          data: isoLocal,
          placar: placarReal,
          status: statusReal,
        }),
      });
      Object.assign(partidaExistente, atualizada);
      return atualizada;
    }
    return null;
  }

  if (somenteAtualizarExistente) {
    return null;
  }

  const novaPartida = await requisicaoApi('/partidas', {
    method: 'POST',
    body: JSON.stringify({
      timeCasaId: timeCasa.id,
      timeForaId: timeFora.id,
      data: isoLocal,
      ...(placarReal ? { placar: placarReal } : {}),
      status: statusReal,
    }),
  });

  if (Array.isArray(partidasAtuais)) {
    partidasAtuais.push(novaPartida);
  }
  return novaPartida;
}

async function importarTodasPartidasExternas(silencioso = false) {
  if (!partidasExternasCache || partidasExternasCache.length === 0) return;

  try {
    const times = await buscarTodasPaginasApi('/times');
    const partidas = await buscarTodasPaginasApi('/partidas');
    const mapaTimes = new Map();
    (times || []).forEach((t) => mapaTimes.set(t.nome.trim().toLowerCase(), t));

    let importadas = 0;
    for (let i = 0; i < partidasExternasCache.length; i++) {
      const ev = partidasExternasCache[i];
      const criada = await importarEventoExternoParaArena(ev, { times, partidas, mapaTimes }, false);
      if (criada) importadas++;
    }

    if (!silencioso && importadas > 0) {
      mostrarToast(`${importadas} partida(s) sincronizada(s) no Mural de Partidas!`);
    }
    await carregarPartidasArena();
  } catch (erro) {
    if (!silencioso) {
      mostrarToast(`Não foi possível sincronizar: ${erro.message}`, 'erro');
    }
  }
}

/* ==========================================================================
   4. MURAL DE PARTIDAS (4 CAMPEONATOS, FAIXA DE 6 DIAS, PAGINAÇÃO 9 POR PÁGINA)
   ========================================================================== */

function extrairDataEHoraArena(dataIso) {
  if (!dataIso) return { data: '', hora: '' };
  try {
    const d = new Date(dataIso);
    if (Number.isNaN(d.getTime())) return { data: dataIso, hora: '' };
    const data = d.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const hora =
      d.toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      }) + 'h';
    return { data, hora };
  } catch {
    return { data: dataIso, hora: '' };
  }
}

/**
 * Seleciona e ordena todas as partidas dos 4 campeonatos (4351, 4404, 4328, 4335) na faixa de 6 dias:
 * Ordem de prioridade dos dias: 1º Hoje (0), 2º Amanhã (+1), 3º (+2), 4º (+3), 5º Ontem (-1), 6º Anteontem (-2).
 */
function selecionarPartidasDoMural(partidasBanco) {
  const mapaOrdemExterna = new Map();
  partidasExternasCache.forEach((ev, idx) => {
    mapaOrdemExterna.set(chaveConfronto(ev.strHomeTeam, ev.strAwayTeam), {
      idx,
      ordemLiga: ev._ordemLiga || 5,
    });
  });

  const filtradas = (partidasBanco || []).filter((p) => {
    const casaNorm = String(p.timeCasa?.nome || '').trim().toLowerCase();
    const foraNorm = String(p.timeFora?.nome || '').trim().toLowerCase();
    if (TIMES_FORA_4_CAMPEONATOS.has(casaNorm) || TIMES_FORA_4_CAMPEONATOS.has(foraNorm)) {
      return false;
    }
    const prioDia = obterPrioridadeDiaMural(p.data);
    if (prioDia > 6) {
      return false;
    }
    if (mapaOrdemExterna.size > 0) {
      return mapaOrdemExterna.has(chaveConfronto(p.timeCasa?.nome, p.timeFora?.nome));
    }
    return true;
  });

  filtradas.sort((a, b) => {
    const prioA = obterPrioridadeDiaMural(a.data);
    const prioB = obterPrioridadeDiaMural(b.data);
    if (prioA !== prioB) return prioA - prioB;

    const infoA = mapaOrdemExterna.get(chaveConfronto(a.timeCasa?.nome, a.timeFora?.nome));
    const infoB = mapaOrdemExterna.get(chaveConfronto(b.timeCasa?.nome, b.timeFora?.nome));
    const ligaA = infoA?.ordemLiga || 5;
    const ligaB = infoB?.ordemLiga || 5;
    if (ligaA !== ligaB) return ligaA - ligaB;

    return String(a.data || '').localeCompare(String(b.data || ''));
  });

  return filtradas;
}

async function carregarPartidasArena() {
  const container = document.getElementById('lista-partidas-arena');
  if (!container) return [];

  try {
    const partidas = await buscarTodasPaginasApi('/partidas');
    const listaMural = selecionarPartidasDoMural(partidas || []);
    partidasArenaCache = listaMural;
    renderizarPartidasArena(listaMural);
    return listaMural;
  } catch {
    if (partidasExternasCache.length > 0) {
      const simuladas = partidasExternasCache.map((ev, i) => {
        const { isoLocal } = converterUtcTheSportsDBParaBrasilia(ev);
        return {
          id: i + 1,
          timeCasa: { nome: ev.strHomeTeam, escudoUrl: ev.strHomeTeamBadge },
          timeFora: { nome: ev.strAwayTeam, escudoUrl: ev.strAwayTeamBadge },
          data: isoLocal,
          placar: ev.intHomeScore && ev.intAwayScore ? `${ev.intHomeScore}x${ev.intAwayScore}` : null,
          status: eventoExternoJaFinalizado(ev) ? 'FINALIZADA' : 'AGENDADA',
          somenteLeituraExterna: true,
        };
      });
      partidasArenaCache = simuladas;
      renderizarPartidasArena(simuladas);
    } else {
      container.innerHTML = `<p class="texto-vazio">Conecte a API Quarkus na porta 8080 para carregar as partidas do Mural.</p>`;
    }
    return [];
  }
}

function renderizarControlesPaginacaoMural(totalItens, totalPaginas) {
  const topo = document.getElementById('paginacao-mural-topo');
  const rodape = document.getElementById('paginacao-mural-rodape');

  if (totalItens === 0 || totalPaginas <= 1) {
    if (topo) topo.innerHTML = '';
    if (rodape) rodape.innerHTML = '';
    return;
  }

  const html = `
    <button type="button" class="btn-seta-pagina btn-mural-anterior" ${paginaAtualMural <= 1 ? 'disabled' : ''} title="Página anterior">
      ◀
    </button>
    <span class="indicador-pagina-mural">Página ${paginaAtualMural} de ${totalPaginas}</span>
    <button type="button" class="btn-seta-pagina btn-mural-proxima" ${paginaAtualMural >= totalPaginas ? 'disabled' : ''} title="Próxima página">
      ▶
    </button>
  `;

  if (topo) topo.innerHTML = html;
  if (rodape) rodape.innerHTML = html;

  document.querySelectorAll('.btn-mural-anterior').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (paginaAtualMural > 1) {
        paginaAtualMural--;
        renderizarPartidasArena(partidasArenaCache);
      }
    });
  });

  document.querySelectorAll('.btn-mural-proxima').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (paginaAtualMural < totalPaginas) {
        paginaAtualMural++;
        renderizarPartidasArena(partidasArenaCache);
      }
    });
  });
}

function renderizarPartidasArena(partidas) {
  const container = document.getElementById('lista-partidas-arena');
  if (!container) return;

  const filtro = document.getElementById('filtro-status-arena')?.value || 'TODAS';
  const filtradas = (partidas || []).filter((p) => {
    const estado = obterEstadoTempoRealPartida(p);
    if (filtro === 'EM_ANDAMENTO') return estado.aoVivo;
    if (filtro === 'ENCERRADAS') return estado.finalizada;
    return true;
  });

  if (filtradas.length === 0) {
    renderizarControlesPaginacaoMural(0, 1);
    container.innerHTML = `<p class="texto-vazio">Nenhuma partida disponível no Mural com este filtro.</p>`;
    return;
  }

  const totalPaginas = Math.max(1, Math.ceil(filtradas.length / LIMITE_MURAL_PARTIDAS));
  if (paginaAtualMural > totalPaginas) paginaAtualMural = totalPaginas;
  if (paginaAtualMural < 1) paginaAtualMural = 1;

  const inicio = (paginaAtualMural - 1) * LIMITE_MURAL_PARTIDAS;
  const partidasPagina = filtradas.slice(inicio, inicio + LIMITE_MURAL_PARTIDAS);

  renderizarControlesPaginacaoMural(filtradas.length, totalPaginas);

  container.innerHTML = partidasPagina
    .map((p) => {
      const nomeCasa = p.timeCasa?.nome || 'Time Casa';
      const nomeFora = p.timeFora?.nome || 'Time Fora';
      const escudoCasa = p.timeCasa?.escudoUrl || ESCUDO_PADRAO;
      const escudoFora = p.timeFora?.escudoUrl || ESCUDO_PADRAO;
      const { placarExibicao, aoVivo, finalizada, faseAoVivo, nomeLiga } = obterEstadoTempoRealPartida(p);
      const { data: dataBr, hora: horaBr } = extrairDataEHoraArena(p.data);

      const textoAoVivo = faseAoVivo ? `AO VIVO • ${escaparHtml(faseAoVivo)}` : 'AO VIVO';
      const badgeStatus = finalizada
        ? `<span class="badge badge-online">✅ FINALIZADA</span>`
        : aoVivo
        ? `<span class="badge badge-aovivo"><span class="ponto-aovivo"></span>${textoAoVivo}</span>`
        : `<span class="badge badge-aviso">⏳ ABERTA PARA DESAFIO</span>`;

      const rodapeHtml =
        p.somenteLeituraExterna && !finalizada
          ? `<div class="card-partida-rodape"><div class="aviso-partida-encerrada">⚠️ API offline — ligue o sistema (docker compose up -d) para desafiar nesta partida</div></div>`
          : !finalizada
          ? `
            <div class="card-partida-rodape">
              <button
                type="button"
                class="btn btn-primario btn-bloco btn-abrir-desafio"
                data-partida-id="${p.id}"
              >
                ⚔️ Desafiar Usuário nesta Partida
              </button>
            </div>
          `
          : '';

      const selecionadaNoBolao = modoSelecaoBolaoAtivo && partidasSelecionadasBolaoIds.has(Number(p.id));
      const caixinhaBolaoHtml =
        modoSelecaoBolaoAtivo && !finalizada
          ? `<span class="caixinha-selecao-bolao ${selecionadaNoBolao ? 'marcada' : ''}" data-check-partida-id="${p.id}" title="Marcar/desmarcar partida para o Bolão">${selecionadaNoBolao ? '✅' : ''}</span>`
          : '';

      const tituloTopoCard = nomeLiga ? `🏆 ${escaparHtml(nomeLiga)}` : `Jogo #${p.id}`;

      return `
        <article class="card-partida ${finalizada ? 'card-partida-finalizada' : 'card-partida-clicavel'} ${selecionadaNoBolao ? 'partida-selecionada-bolao' : ''}" data-card-partida-id="${p.id}">
          <div class="card-partida-topo">
            <div style="display:flex;align-items:center;gap:8px;min-width:0;">
              ${caixinhaBolaoHtml}
              <span class="liga-tag" title="${tituloTopoCard}">${tituloTopoCard}</span>
            </div>
            ${badgeStatus}
          </div>

          <div class="confronto">
            <div class="time-bloco">
              <img src="${escaparHtml(escudoCasa)}" alt="${escaparHtml(nomeCasa)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
              <span class="nome-time">${escaparHtml(nomeCasa)}</span>
            </div>

            <div class="placar-central">
              <span class="placar-numero">${escaparHtml(placarExibicao)}</span>
              <span class="versus-label">📅 ${escaparHtml(dataBr)}</span>
              <span class="horario-partida">🕒 ${escaparHtml(horaBr)}</span>
            </div>

            <div class="time-bloco">
              <img src="${escaparHtml(escudoFora)}" alt="${escaparHtml(nomeFora)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
              <span class="nome-time">${escaparHtml(nomeFora)}</span>
            </div>
          </div>

          ${rodapeHtml}
        </article>
      `;
    })
    .join('');

  // Ao clicar no botão ou no card da partida, abre o Card de Desafio X1 (ou marca ✅ se estiver no Modo Bolão)
  container.querySelectorAll('.btn-abrir-desafio').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (modoSelecaoBolaoAtivo) {
        alternarSelecaoPartidaBolao(Number(btn.dataset.partidaId));
        return;
      }
      abrirModalDesafio(Number(btn.dataset.partidaId));
    });
  });

  container.querySelectorAll('.card-partida-clicavel').forEach((card) => {
    card.addEventListener('click', (ev) => {
      if (modoSelecaoBolaoAtivo) {
        alternarSelecaoPartidaBolao(Number(card.dataset.cardPartidaId));
        return;
      }
      if (ev.target.closest('button')) return;
      abrirModalDesafio(Number(card.dataset.cardPartidaId));
    });
  });
}

async function abrirModalDesafio(partidaId) {
  const sessao = obterSessao();
  if (!sessao || !sessao.usuarioId) {
    mostrarToast('Faça login primeiro para desafiar outro usuário!', 'erro');
    selecionarAba('auth');
    return;
  }

  const partida = partidasArenaCache.find((p) => Number(p.id) === Number(partidaId));
  if (!partida) return;

  if (partida.somenteLeituraExterna) {
    mostrarToast('A API está offline. Suba o sistema para criar desafios nesta partida.', 'erro');
    return;
  }

  if (partida.status === 'FINALIZADA') {
    mostrarToast('Esta partida já foi encerrada.', 'erro');
    return;
  }

  await sincronizarDadosUsuarioLogado();

  const nomeCasa = partida.timeCasa?.nome || 'Time Mandante';
  const nomeFora = partida.timeFora?.nome || 'Time Visitante';
  const escudoCasa = partida.timeCasa?.escudoUrl || ESCUDO_PADRAO;
  const escudoFora = partida.timeFora?.escudoUrl || ESCUDO_PADRAO;
  const { data: dataBr, hora: horaBr } = extrairDataEHoraArena(partida.data);

  document.getElementById('desafio-partida-id').value = String(partida.id);
  document.getElementById('modal-desafio-titulo').textContent = `Desafiar Usuário — ${nomeCasa} x ${nomeFora}`;
  document.getElementById('label-opcao-mandante').textContent = `🏠 Vitória ${nomeCasa}`;
  document.getElementById('label-opcao-visitante').textContent = `✈️ Vitória ${nomeFora}`;

  const saldoAtual = usuarioLogadoDados?.saldo ?? 0;
  document.getElementById('desafio-info-saldo').innerHTML =
    `Seu saldo disponível: <strong class="destaque-verde">${formatarMoeda(saldoAtual)}</strong>. O valor apostado ficará retido até o término da partida.`;

  document.getElementById('modal-desafio-confronto').innerHTML = `
    <div class="time-bloco">
      <img src="${escaparHtml(escudoCasa)}" alt="${escaparHtml(nomeCasa)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
      <span class="nome-time">${escaparHtml(nomeCasa)}</span>
    </div>
    <div class="placar-central">
      <span class="placar-numero">VS</span>
      <span class="versus-label">📅 ${escaparHtml(dataBr)}</span>
      <span class="horario-partida">🕒 ${escaparHtml(horaBr)}</span>
    </div>
    <div class="time-bloco">
      <img src="${escaparHtml(escudoFora)}" alt="${escaparHtml(nomeFora)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
      <span class="nome-time">${escaparHtml(nomeFora)}</span>
    </div>
  `;

  // Carrega lista de e-mails de outros usuários cadastrados para facilitar o preenchimento
  try {
    const usuarios = await requisicaoApi('/usuarios?pagina=0&tamanho=100');
    const datalist = document.getElementById('lista-emails-sugeridos');
    if (datalist && Array.isArray(usuarios)) {
      datalist.innerHTML = usuarios
        .filter((u) => Number(u.id) !== Number(sessao.usuarioId))
        .map((u) => `<option value="${escaparHtml(u.email)}">${escaparHtml(u.nome)} (Saldo: ${formatarMoeda(u.saldo)})</option>`)
        .join('');
    }
  } catch {
    // ignora caso offline
  }

  document.getElementById('modal-desafio-overlay')?.classList.remove('oculto');
}

function fecharModalDesafio() {
  document.getElementById('modal-desafio-overlay')?.classList.add('oculto');
}

async function enviarNovoDesafio(evento) {
  evento.preventDefault();
  const sessao = obterSessao();
  if (!sessao || !sessao.usuarioId) {
    mostrarToast('Faça login para criar um desafio.', 'erro');
    return;
  }

  const partidaId = Number(document.getElementById('desafio-partida-id').value);
  const emailDesafiado = document.getElementById('desafio-email-adversario').value.trim();
  const valor = Number(document.getElementById('desafio-valor').value);
  const radioSelecionado = document.querySelector('input[name="opcaoDesafiante"]:checked');

  if (!radioSelecionado) {
    mostrarToast('Selecione em qual resultado você está apostando!', 'erro');
    return;
  }

  try {
    const criado = await requisicaoApi('/desafios', {
      method: 'POST',
      body: JSON.stringify({
        desafianteId: sessao.usuarioId,
        partidaId,
        emailDesafiado,
        opcaoDesafiante: radioSelecionado.value,
        valor,
      }),
    });

    fecharModalDesafio();
    document.getElementById('form-criar-desafio').reset();
    await sincronizarDadosUsuarioLogado();
    mostrarToast(
      `📨 Convite de Desafio X1 #${criado.id} enviado com sucesso para ${emailDesafiado}! Valor de ${formatarMoeda(valor)} retido.`,
      'sucesso',
      8000
    );
    selecionarAba('palpites');
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
}

/* ==========================================================================
   5. CONVITES RECEBIDOS (USUÁRIO B) E ABA "MINHAS APOSTAS"
   ========================================================================== */

function atualizarBadgeContadorAba(idElemento, quantidade) {
  const badge = document.getElementById(idElemento);
  if (!badge) return;
  if (quantidade > 0) {
    badge.textContent = String(quantidade);
    badge.classList.remove('oculto');
  } else {
    badge.textContent = '0';
    badge.classList.add('oculto');
  }
}

async function carregarConvitesPendentes() {
  const secao = document.getElementById('secao-convites-pendentes');
  const container = document.getElementById('lista-convites-pendentes');
  const sessao = obterSessao();

  if (!secao || !container || !sessao || !sessao.usuarioId || !apiOnline) {
    secao?.classList.add('oculto');
    atualizarBadgeContadorAba('badge-notif-palpites', 0);
    atualizarBadgeContadorAba('badge-notif-boloes', 0);
    return;
  }

  try {
    const desafios = await requisicaoApi(`/desafios?usuarioId=${sessao.usuarioId}&pagina=0&tamanho=50`);
    const pendentesParaMim = (desafios || []).filter(
      (d) => d.status === 'PENDENTE' && Number(d.desafiado?.id) === Number(sessao.usuarioId)
    );
    atualizarBadgeContadorAba('badge-notif-palpites', pendentesParaMim.length);

    pendentesParaMim.forEach((d) => {
      if (!convitesDesafioNotificadosIds.has(Number(d.id))) {
        convitesDesafioNotificadosIds.add(Number(d.id));
        const jogo = `${d.partida?.timeCasa?.nome || 'Mandante'} x ${d.partida?.timeFora?.nome || 'Visitante'}`;
        mostrarToast(
          `🔔 Você recebeu um convite de Desafio X1 (#${d.id}) de ${d.desafiante?.nome || 'um usuário'} na partida ${jogo} (${formatarMoeda(d.valor)})!`,
          'sucesso',
          8000
        );
      }
    });

    if (pendentesParaMim.length === 0) {
      secao.classList.add('oculto');
    } else {
      secao.classList.remove('oculto');
      container.innerHTML = pendentesParaMim.map((d) => montarCardConviteParaAceite(d)).join('');
      registrarEventosAceiteRecusa(container);
    }
  } catch {
    secao.classList.add('oculto');
    atualizarBadgeContadorAba('badge-notif-palpites', 0);
  }

  // Verifica também se o usuário convidado recebeu convite(s) de Bolão
  try {
    const boloes = await requisicaoApi(`/boloes?usuarioId=${encodeURIComponent(sessao.usuarioId)}`);
    let qtdBoloesPendentes = 0;
    (boloes || []).forEach((b) => {
      if (b.status !== 'ABERTO') return;
      const minhaPart = (b.participantes || []).find(
        (p) => Number(p.usuario?.id) === Number(sessao.usuarioId) && p.status === 'PENDENTE'
      );
      if (minhaPart) {
        qtdBoloesPendentes++;
        if (!convitesBolaoNotificadosIds.has(Number(b.id))) {
          convitesBolaoNotificadosIds.add(Number(b.id));
          mostrarToast(
            `🔔 Você recebeu um convite para o Bolão #${b.id} enviado por ${b.criador?.nome || 'um usuário'} (Valor: ${formatarMoeda(b.valorCota)})! Acesse a aba "🎲 Meus Bolões".`,
            'sucesso',
            8000
          );
        }
      }
    });
    atualizarBadgeContadorAba('badge-notif-boloes', qtdBoloesPendentes);
  } catch {
    atualizarBadgeContadorAba('badge-notif-boloes', 0);
  }
}

function montarCardConviteParaAceite(d) {
  const partida = d.partida || {};
  const nomeCasa = partida.timeCasa?.nome || 'Time Mandante';
  const nomeFora = partida.timeFora?.nome || 'Time Visitante';
  const opcaoBloqueada = d.opcaoDesafiante;

  const opcoes = [
    { codigo: 'MANDANTE', rotulo: `🏠 Vitória ${nomeCasa}` },
    { codigo: 'EMPATE', rotulo: '🤝 Empate' },
    { codigo: 'VISITANTE', rotulo: `✈️ Vitória ${nomeFora}` },
  ];

  const htmlOpcoes = opcoes
    .map((op) => {
      const bloqueada = op.codigo === opcaoBloqueada;
      return `
        <label class="opcao-desafio-card ${bloqueada ? 'opcao-bloqueada' : ''}">
          <input
            type="radio"
            name="opcaoAceite_${d.id}"
            value="${op.codigo}"
            ${bloqueada ? 'disabled' : 'required'}
          />
          <span class="opcao-titulo">${escaparHtml(op.rotulo)}</span>
          <small>${bloqueada ? `🔒 Escolhida por ${escaparHtml(d.desafiante?.nome)}` : 'Disponível para você'}</small>
        </label>
      `;
    })
    .join('');

  return `
    <article class="card-partida" style="border-color: var(--amarelo-aviso);">
      <div class="card-partida-topo">
        <span class="liga-tag">Convite #${d.id} • ${escaparHtml(nomeCasa)} x ${escaparHtml(nomeFora)}</span>
        <span class="badge badge-aviso">💰 Aposta: ${formatarMoeda(d.valor)}</span>
      </div>

      <p style="font-size: 0.88rem; color: var(--texto);">
        O usuário <strong>${escaparHtml(d.desafiante?.nome)}</strong> (<code>${escaparHtml(d.desafiante?.email)}</code>)
        desafiou você apostando em <strong>${escaparHtml(traduzirOpcaoDesafio(d.opcaoDesafiante, partida))}</strong>!
      </p>

      <form class="form-aceitar-desafio" data-desafio-id="${d.id}">
        <div class="grade-opcoes-desafio" style="margin: 8px 0;">
          ${htmlOpcoes}
        </div>
        <div style="display: flex; gap: 8px; margin-top: 8px;">
          <button type="submit" class="btn btn-primario" style="flex: 1;">
            ✅ Aceitar Desafio (Reter ${formatarMoeda(d.valor)})
          </button>
          <button type="button" class="btn btn-perigo btn-recusar-desafio" data-desafio-id="${d.id}">
            ❌ Recusar
          </button>
        </div>
      </form>
    </article>
  `;
}

function registrarEventosAceiteRecusa(container) {
  const sessao = obterSessao();
  if (!sessao) return;

  container.querySelectorAll('.form-aceitar-desafio').forEach((form) => {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const desafioId = Number(form.dataset.desafioId);
      const radio = form.querySelector(`input[name="opcaoAceite_${desafioId}"]:checked`);
      if (!radio) {
        mostrarToast('Escolha uma das opções disponíveis para aceitar a aposta!', 'erro');
        return;
      }

      try {
        await requisicaoApi(`/desafios/${desafioId}/aceitar`, {
          method: 'POST',
          body: JSON.stringify({
            usuarioId: sessao.usuarioId,
            opcaoDesafiado: radio.value,
          }),
        });
        mostrarToast(`Desafio #${desafioId} aceito! Os valores dos dois jogadores estão retidos até o fim da partida.`);
        await sincronizarDadosUsuarioLogado();
        await carregarConvitesPendentes();
        await carregarMinhasApostas();
      } catch (erro) {
        mostrarToast(erro.message, 'erro');
      }
    });
  });

  container.querySelectorAll('.btn-recusar-desafio').forEach((btn) => {
    btn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const desafioId = Number(btn.dataset.desafioId);
      try {
        await requisicaoApi(`/desafios/${desafioId}/recusar`, {
          method: 'POST',
          body: JSON.stringify({ usuarioId: sessao.usuarioId }),
        });
        mostrarToast(`Convite #${desafioId} recusado. O saldo retido foi devolvido ao desafiante.`);
        await sincronizarDadosUsuarioLogado();
        await carregarConvitesPendentes();
        await carregarMinhasApostas();
      } catch (erro) {
        mostrarToast(erro.message, 'erro');
      }
    });
  });
}

async function carregarMinhasApostas() {
  const container = document.getElementById('lista-meus-palpites');
  if (!container) return [];

  const sessao = obterSessao();
  if (!sessao || !sessao.usuarioId) {
    container.innerHTML = `
      <div class="texto-vazio">
        <p style="margin-bottom: 12px;">🔐 Entre na sua conta para visualizar e gerenciar <strong>Minhas Apostas (Desafios X1)</strong>.</p>
        <button type="button" id="btn-ir-login-palpites" class="btn btn-primario">
          Entrar / Criar Conta Agora
        </button>
      </div>
    `;
    document.getElementById('btn-ir-login-palpites')?.addEventListener('click', () => selecionarAba('auth'));
    return [];
  }

  await sincronizarDadosUsuarioLogado();

  try {
    const query = ehAdmin() ? '' : `&usuarioId=${encodeURIComponent(sessao.usuarioId)}`;
    const desafios = await requisicaoApi(`/desafios?pagina=0&tamanho=100${query}`);
    const lista = Array.isArray(desafios) ? desafios : [];
    desafiosCache = lista;

    atualizarResumoFinanceiroEApostas(lista);

    const filtroStatus = document.getElementById('filtro-escopo-palpites')?.value || 'todos_meus';
    const filtrados =
      filtroStatus === 'todos_meus' ? lista : lista.filter((d) => d.status === filtroStatus);

    renderizarMinhasApostas(filtrados);
    return filtrados;
  } catch (erro) {
    container.innerHTML = `<p class="texto-vazio">⚠️ Não foi possível carregar suas apostas (${escaparHtml(erro.message)}).</p>`;
    return [];
  }
}

function atualizarResumoFinanceiroEApostas(desafios) {
  const sessao = obterSessao();
  const saldoDisp = usuarioLogadoDados?.saldo ?? 0;
  const saldoRet = usuarioLogadoDados?.saldoRetido ?? 0;

  let ativos = 0;
  let vencidos = 0;
  (desafios || []).forEach((d) => {
    if (d.status === 'PENDENTE' || d.status === 'ACEITO') ativos++;
    if (d.status === 'FINALIZADO' && sessao && Number(d.vencedor?.id) === Number(sessao.usuarioId)) {
      vencidos++;
    }
  });

  const elDisp = document.getElementById('stat-saldo-disponivel');
  const elRet = document.getElementById('stat-saldo-retido');
  const elAtivos = document.getElementById('stat-desafios-ativos');
  const elVencidos = document.getElementById('stat-desafios-vencidos');

  if (elDisp) elDisp.textContent = formatarMoeda(saldoDisp);
  if (elRet) elRet.textContent = formatarMoeda(saldoRet);
  if (elAtivos) elAtivos.textContent = String(ativos);
  if (elVencidos) elVencidos.textContent = String(vencidos);
}

function renderizarMinhasApostas(desafios) {
  const container = document.getElementById('lista-meus-palpites');
  if (!container) return;

  if (!desafios || desafios.length === 0) {
    container.innerHTML = `
      <p class="texto-vazio">
        🎯 Nenhuma aposta encontrada com este filtro. Vá em <strong>"🏟️ Mural de Partidas"</strong> e clique em uma partida para desafiar outro usuário!
      </p>
    `;
    return;
  }

  const sessao = obterSessao();

  container.innerHTML = desafios
    .map((d) => {
      const partida = d.partida || {};
      const nomeCasa = partida.timeCasa?.nome || 'Time Mandante';
      const nomeFora = partida.timeFora?.nome || 'Time Visitante';
      const escudoCasa = partida.timeCasa?.escudoUrl || ESCUDO_PADRAO;
      const escudoFora = partida.timeFora?.escudoUrl || ESCUDO_PADRAO;
      const { data: dataBr, hora: horaBr } = extrairDataEHoraArena(partida.data);

      const souDesafiante = sessao && Number(d.desafiante?.id) === Number(sessao.usuarioId);
      const souDesafiado = sessao && Number(d.desafiado?.id) === Number(sessao.usuarioId);
      const adversario = souDesafiante ? d.desafiado : d.desafiante;
      const minhaOpcao = souDesafiante ? d.opcaoDesafiante : d.opcaoDesafiado;
      const opcaoAdversario = souDesafiante ? d.opcaoDesafiado : d.opcaoDesafiante;

      let badgeStatus = `<span class="badge badge-aviso">⏳ PENDENTE</span>`;
      if (d.status === 'ACEITO') {
        badgeStatus = `<span class="badge badge-info">🔒 ACEITO (VALORES RETIDOS)</span>`;
      } else if (d.status === 'FINALIZADO') {
        if (!d.vencedor) {
          badgeStatus = `<span class="badge badge-aviso">⚖️ SEM VENCEDOR (-2,5% CADA)</span>`;
        } else if (sessao && Number(d.vencedor.id) === Number(sessao.usuarioId)) {
          badgeStatus = `<span class="badge badge-online">🏆 VOCÊ VENCEU (+${formatarMoeda(d.premioVencedor)})</span>`;
        } else {
          badgeStatus = `<span class="badge badge-offline">❌ DERROTA (${escaparHtml(d.vencedor.nome)} venceu)</span>`;
        }
      } else if (d.status === 'CANCELADO') {
        badgeStatus = `<span class="badge badge-offline">🚫 CANCELADO</span>`;
      } else if (d.status === 'RECUSADO') {
        badgeStatus = `<span class="badge badge-offline">❌ RECUSADO</span>`;
      } else if (d.status === 'EXPIRADO') {
        badgeStatus = `<span class="badge badge-offline">⌛ EXPIRADO (GOL/FIM)</span>`;
      }

      // Botões de ação conforme o estado e o papel na aposta
      let rodapeAcao = `
        <button type="button" class="btn btn-secundario btn-pequeno btn-abrir-detalhe-aposta" data-desafio-id="${d.id}">
          🔍 Abrir Detalhes da Aposta
        </button>
      `;

      if (d.status === 'PENDENTE' && souDesafiante) {
        rodapeAcao = `
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <button type="button" class="btn btn-secundario btn-pequeno btn-abrir-detalhe-aposta" data-desafio-id="${d.id}" style="flex: 1;">
              🔍 Ver Card Completo
            </button>
            <button type="button" class="btn btn-perigo btn-pequeno btn-cancelar-desafio" data-desafio-id="${d.id}">
              🚫 Cancelar Convite
            </button>
          </div>
        `;
      } else if (d.status === 'PENDENTE' && souDesafiado) {
        rodapeAcao = `
          <button type="button" class="btn btn-primario btn-pequeno btn-abrir-detalhe-aposta" data-desafio-id="${d.id}">
            🔔 Responder Convite (Aceitar / Recusar)
          </button>
        `;
      }

      return `
        <article class="card-partida card-partida-clicavel" data-card-desafio-id="${d.id}">
          <div class="card-partida-topo">
            <span class="liga-tag">Aposta #${d.id} • 📅 ${escaparHtml(dataBr)} (${escaparHtml(horaBr)})</span>
            ${badgeStatus}
          </div>

          <div class="confronto">
            <div class="time-bloco">
              <img src="${escaparHtml(escudoCasa)}" alt="${escaparHtml(nomeCasa)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
              <span class="nome-time">${escaparHtml(nomeCasa)}</span>
            </div>
            <div class="placar-central">
              <span class="placar-numero">${formatarMoeda(d.valor)}</span>
              <span class="versus-label">${partida.placar ? `Placar: ${escaparHtml(partida.placar)}` : 'Valor da Aposta'}</span>
            </div>
            <div class="time-bloco">
              <img src="${escaparHtml(escudoFora)}" alt="${escaparHtml(nomeFora)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
              <span class="nome-time">${escaparHtml(nomeFora)}</span>
            </div>
          </div>

          <div class="comparativo-placares">
            <div class="caixa-placar-info">
              <span>👤 Sua Escolha</span>
              <strong class="destaque-verde" style="font-size: 0.92rem;">${escaparHtml(traduzirOpcaoDesafio(minhaOpcao, partida))}</strong>
            </div>
            <div class="caixa-placar-info">
              <span>⚔️ Adversário: ${escaparHtml(adversario?.nome || 'Usuário')}</span>
              <strong class="destaque-azul" style="font-size: 0.92rem;">${escaparHtml(traduzirOpcaoDesafio(opcaoAdversario, partida))}</strong>
            </div>
          </div>

          <div class="card-partida-rodape">
            ${rodapeAcao}
          </div>
        </article>
      `;
    })
    .join('');

  // Ao clicar no card ou no botão de detalhes, abre o Modal com todos os dados da aposta
  container.querySelectorAll('[data-card-desafio-id]').forEach((card) => {
    card.addEventListener('click', (ev) => {
      if (ev.target.closest('.btn-cancelar-desafio')) return;
      abrirModalDetalheAposta(Number(card.dataset.cardDesafioId));
    });
  });

  // Cancelamento do convite pelo Usuário A (somente antes de B aceitar)
  container.querySelectorAll('.btn-cancelar-desafio').forEach((btn) => {
    btn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const desafioId = Number(btn.dataset.desafioId);
      btn.disabled = true;
      try {
        await requisicaoApi(`/desafios/${desafioId}/cancelar`, {
          method: 'POST',
          body: JSON.stringify({ usuarioId: sessao.usuarioId }),
        });
        mostrarToast(`Convite #${desafioId} cancelado! O valor retido voltou para o seu saldo disponível.`);
        await carregarMinhasApostas();
      } catch (erro) {
        mostrarToast(erro.message, 'erro');
        btn.disabled = false;
      }
    });
  });
}

function abrirModalDetalheAposta(desafioId) {
  const d = desafiosCache.find((item) => Number(item.id) === Number(desafioId));
  if (!d) return;

  const sessao = obterSessao();
  const partida = d.partida || {};
  const nomeCasa = partida.timeCasa?.nome || 'Time Mandante';
  const nomeFora = partida.timeFora?.nome || 'Time Visitante';
  const souDesafiante = sessao && Number(d.desafiante?.id) === Number(sessao.usuarioId);
  const souDesafiado = sessao && Number(d.desafiado?.id) === Number(sessao.usuarioId);

  document.getElementById('detalhe-aposta-badge').textContent = `APOSTA X1 #${d.id} • ${d.status}`;
  document.getElementById('detalhe-aposta-titulo').textContent = `${nomeCasa} x ${nomeFora}`;

  const comissaoEstimada = Number(d.valor || 0) * 0.05;
  const premioEstimado = Number(d.valor || 0) * 2 - comissaoEstimada;

  let blocoAcoes = '';
  if (d.status === 'PENDENTE' && souDesafiante) {
    blocoAcoes = `
      <button type="button" id="btn-modal-cancelar-convite" class="btn btn-perigo btn-bloco" data-desafio-id="${d.id}">
        🚫 Cancelar Meu Convite e Receber ${formatarMoeda(d.valor)} de Volta
      </button>
    `;
  } else if (d.status === 'PENDENTE' && souDesafiado) {
    blocoAcoes = montarCardConviteParaAceite(d);
  }

  const corpo = document.getElementById('detalhe-aposta-corpo');
  corpo.innerHTML = `
    <div class="bloco-detalhe-x1">
      <div class="linha-detalhe-x1">
        <span>👤 Desafiante</span>
        <strong>${escaparHtml(d.desafiante?.nome)}</strong>
      </div>
      <div class="linha-detalhe-x1">
        <span>🎯 Palpite</span>
        <strong class="destaque-verde">${escaparHtml(traduzirOpcaoDesafio(d.opcaoDesafiante, partida))}</strong>
      </div>
      <div class="linha-detalhe-x1">
        <span>⚔️ Desafiado</span>
        <strong>${escaparHtml(d.desafiado?.nome)}</strong>
      </div>
      <div class="linha-detalhe-x1">
        <span>🎯 Palpite</span>
        <strong class="destaque-azul">${escaparHtml(traduzirOpcaoDesafio(d.opcaoDesafiado, partida))}</strong>
      </div>
    </div>

    <div class="bloco-detalhe-x1">
      <div class="linha-detalhe-x1">
        <span>💰 Valor Apostado por Jogador</span>
        <strong>${formatarMoeda(d.valor)}</strong>
      </div>
      <div class="linha-detalhe-x1">
        <span>🏦 Comissão da Plataforma (5%)</span>
        <strong class="destaque-amarelo">${formatarMoeda(d.status === 'FINALIZADO' ? d.comissaoCasa : comissaoEstimada)}</strong>
      </div>
      <div class="linha-detalhe-x1">
        <span>🏆 Retorno Total ao Vencedor (Seu valor + 95% do adversário)</span>
        <strong class="destaque-verde">${formatarMoeda(d.status === 'FINALIZADO' ? d.premioVencedor : premioEstimado)}</strong>
      </div>
      <div class="linha-detalhe-x1">
        <span>🏟️ Status da Partida</span>
        <strong>${escaparHtml(partida.status || 'AGENDADA')} ${partida.placar ? `(${escaparHtml(partida.placar)})` : ''}</strong>
      </div>
    </div>

    ${blocoAcoes}
  `;

  if (d.status === 'PENDENTE' && souDesafiado) {
    registrarEventosAceiteRecusa(corpo);
  }

  document.getElementById('btn-modal-cancelar-convite')?.addEventListener('click', async () => {
    try {
      await requisicaoApi(`/desafios/${d.id}/cancelar`, {
        method: 'POST',
        body: JSON.stringify({ usuarioId: sessao.usuarioId }),
      });
      document.getElementById('modal-detalhe-aposta-overlay')?.classList.add('oculto');
      mostrarToast(`Convite #${d.id} cancelado e saldo devolvido!`);
      await carregarMinhasApostas();
    } catch (erro) {
      mostrarToast(erro.message, 'erro');
    }
  });

  document.getElementById('modal-detalhe-aposta-overlay')?.classList.remove('oculto');
}

/* ==========================================================================
   6. RANKING DE USUÁRIOS (2 RANKINGS: DESAFIOS X1 E BOLÕES, 4 COLUNAS) E PAINEL ADMIN
   ========================================================================== */

let modoRankingAtual = 'x1';

function alternarModoRanking(novoModo) {
  modoRankingAtual = novoModo === 'boloes' ? 'boloes' : 'x1';
  const btnX1 = document.getElementById('btn-subranking-x1');
  const btnBoloes = document.getElementById('btn-subranking-boloes');
  const thColuna = document.getElementById('th-coluna-vitorias-ranking');
  const subtitulo = document.getElementById('subtitulo-ranking-plataforma');

  if (btnX1 && btnBoloes) {
    btnX1.className = modoRankingAtual === 'x1' ? 'btn btn-primario' : 'btn btn-secundario';
    btnBoloes.className = modoRankingAtual === 'boloes' ? 'btn btn-primario' : 'btn btn-secundario';
  }
  if (thColuna) {
    thColuna.textContent = modoRankingAtual === 'x1' ? 'X1 Vencidos' : 'Bolões Vencidos';
  }
  if (subtitulo) {
    subtitulo.textContent =
      modoRankingAtual === 'x1'
        ? 'Ranking de ganhadores de desafios individuais (X1).'
        : 'Ranking de vencedores de bolões.';
  }
  carregarRanking();
}

function obterIdsVencedoresBolaoFinalizado(bolao) {
  if (!bolao || bolao.status !== 'FINALIZADO') return [];
  const ativos = (bolao.participantes || []).filter(
    (p) => p.status === 'CONFIRMADO' || p.status === 'ACEITO'
  );
  if (ativos.length === 0) return [];
  const maiorPontuacao = Math.max(...ativos.map((p) => Number(p.pontosTotais || 0)));
  if (maiorPontuacao <= 0) return [];
  const primeiros = ativos.filter((p) => Number(p.pontosTotais || 0) === maiorPontuacao);
  if (primeiros.length === ativos.length) return [];
  return primeiros.map((p) => Number(p.usuario?.id)).filter(Boolean);
}

async function carregarRanking() {
  const tbody = document.getElementById('corpo-tabela-ranking');
  if (!tbody) return [];

  try {
    const [usuarios, desafios, boloes] = await Promise.all([
      requisicaoApi('/usuarios?pagina=0&tamanho=100'),
      requisicaoApi('/desafios?pagina=0&tamanho=100').catch(() => []),
      requisicaoApi('/boloes').catch(() => []),
    ]);

    const listaUsuarios = (Array.isArray(usuarios) ? usuarios : []).filter(
      (u) => !String(u.email || '').trim().toLowerCase().startsWith('admin@')
    );

    if (listaUsuarios.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="texto-vazio">Nenhum usuário cadastrado.</td></tr>`;
      return [];
    }

    const contagemVitorias = new Map();
    listaUsuarios.forEach((u) => contagemVitorias.set(Number(u.id), 0));

    if (modoRankingAtual === 'x1') {
      (Array.isArray(desafios) ? desafios : []).forEach((d) => {
        if (d.status === 'FINALIZADO' && d.vencedor?.id) {
          const vid = Number(d.vencedor.id);
          if (contagemVitorias.has(vid)) {
            contagemVitorias.set(vid, contagemVitorias.get(vid) + 1);
          }
        }
      });
    } else {
      (Array.isArray(boloes) ? boloes : []).forEach((b) => {
        const idsVencedores = obterIdsVencedoresBolaoFinalizado(b);
        idsVencedores.forEach((vid) => {
          if (contagemVitorias.has(vid)) {
            contagemVitorias.set(vid, contagemVitorias.get(vid) + 1);
          }
        });
      });
    }

    const ordenados = [...listaUsuarios].sort((a, b) => {
      const va = contagemVitorias.get(Number(a.id)) || 0;
      const vb = contagemVitorias.get(Number(b.id)) || 0;
      if (vb !== va) return vb - va;
      return String(a.nome || '').localeCompare(String(b.nome || ''));
    });

    const sessao = obterSessao();
    const medalhas = { 1: '🥇 1º', 2: '🥈 2º', 3: '🥉 3º' };
    let posicaoAtual = 1;
    let valorAnterior = null;

    tbody.innerHTML = ordenados
      .map((u) => {
        const qtdVencidos = contagemVitorias.get(Number(u.id)) || 0;
        if (valorAnterior !== null && qtdVencidos < valorAnterior) {
          posicaoAtual++;
        }
        valorAnterior = qtdVencidos;

        const rotuloPosicao = medalhas[posicaoAtual] || `${posicaoAtual}º`;
        const ehUsuarioAtual = sessao && Number(sessao.usuarioId) === Number(u.id);
        const classeLinha = ehUsuarioAtual ? 'linha-usuario-atual' : '';
        const tagVoce = ehUsuarioAtual ? ' <span class="badge badge-online">Você</span>' : '';

        return `
          <tr class="${classeLinha}">
            <td><strong>${rotuloPosicao}</strong></td>
            <td><strong>${escaparHtml(u.nome)}</strong>${tagVoce}</td>
            <td><code>${escaparHtml(u.email)}</code></td>
            <td class="col-direita">
              <span class="pontos-pill">${qtdVencidos}</span>
            </td>
          </tr>
        `;
      })
      .join('');

    return ordenados;
  } catch (erro) {
    tbody.innerHTML = `<tr><td colspan="4" class="texto-vazio">⚠️ Erro ao carregar usuários (${escaparHtml(erro.message)}).</td></tr>`;
    return [];
  }
}

function renderizarSeletorCompeticoesAdmin() {
  const gradeQuadradinhos = document.getElementById('grade-quadradinhos-competicoes');
  const listaLinhas = document.getElementById('lista-linhas-competicoes-selecionadas');
  const badgeContador = document.getElementById('badge-contador-competicoes-admin');
  const btnConfirmar = document.getElementById('btn-confirmar-competicoes-mural');
  if (!gradeQuadradinhos || !listaLinhas) return;

  const qtd = rascunhoIdsCompeticoesAdmin.length;
  if (badgeContador) {
    badgeContador.textContent = `${qtd} / 4 selecionada${qtd === 1 ? '' : 's'}`;
    badgeContador.className = `badge ${qtd >= 1 && qtd <= 4 ? 'badge-online' : 'badge-aviso'}`;
  }
  if (btnConfirmar) {
    btnConfirmar.disabled = qtd < 1 || qtd > 4;
  }

  // Lado Esquerdo: Quadradinhos clicáveis com checkbox + nome da competição + código da API
  gradeQuadradinhos.innerHTML = CATALOGO_COMPETICOES_MURAL.map((comp) => {
    const pos = rascunhoIdsCompeticoesAdmin.indexOf(comp.id);
    const marcada = pos !== -1;
    return `
      <button
        type="button"
        class="quadradinho-competicao ${marcada ? 'marcado' : ''}"
        data-competicao-id="${escaparHtml(comp.id)}"
        title="${escaparHtml(comp.nome)} (API ID: ${escaparHtml(comp.id)})"
      >
        <span class="caixa-check-competicao">${marcada ? '✓' : ''}</span>
        <div class="info-quadradinho-competicao">
          <strong class="nome-quadradinho-competicao">${escaparHtml(comp.nome)}</strong>
          <small class="codigo-quadradinho-competicao">Código API: #${escaparHtml(comp.id)}</small>
        </div>
        ${marcada ? `<span class="ordem-pill-competicao">${pos + 1}ª</span>` : ''}
      </button>
    `;
  }).join('');

  gradeQuadradinhos.querySelectorAll('.quadradinho-competicao').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.competicaoId;
      if (!id) return;
      const idx = rascunhoIdsCompeticoesAdmin.indexOf(id);
      if (idx !== -1) {
        if (rascunhoIdsCompeticoesAdmin.length <= 1) {
          mostrarToast('Mantenha pelo menos 1 competição selecionada para o Mural!', 'erro', 3000);
          return;
        }
        rascunhoIdsCompeticoesAdmin.splice(idx, 1);
      } else {
        if (rascunhoIdsCompeticoesAdmin.length >= 4) {
          mostrarToast('Você pode selecionar no máximo 4 competições para o Mural!', 'erro', 3000);
          return;
        }
        rascunhoIdsCompeticoesAdmin.push(id);
      }
      renderizarSeletorCompeticoesAdmin();
    });
  });

  // Lado Direito: Lista de linhas das competições escolhidas (1 a 4)
  if (rascunhoIdsCompeticoesAdmin.length === 0) {
    listaLinhas.innerHTML = `<p class="texto-vazio">Marque ao menos 1 competição nos quadradinhos ao lado.</p>`;
  } else {
    listaLinhas.innerHTML = rascunhoIdsCompeticoesAdmin
      .map((id, idx) => {
        const comp = CATALOGO_COMPETICOES_MURAL.find((c) => c.id === id);
        if (!comp) return '';
        return `
          <div class="linha-competicao-selecionada">
            <div class="linha-competicao-esquerda">
              <span class="ordem-linha-competicao">${idx + 1}ª</span>
              <div>
                <strong>${escaparHtml(comp.nome)}</strong>
                <small>TheSportsDB ID: <code>${escaparHtml(comp.id)}</code> • Temporada ${escaparHtml(comp.temporada)}</small>
              </div>
            </div>
            <button
              type="button"
              class="btn-remover-linha-competicao"
              data-remover-comp-id="${escaparHtml(comp.id)}"
              title="Remover da seleção"
            >
              ✕
            </button>
          </div>
        `;
      })
      .join('');

    listaLinhas.querySelectorAll('.btn-remover-linha-competicao').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.removerCompId;
        if (!id) return;
        if (rascunhoIdsCompeticoesAdmin.length <= 1) {
          mostrarToast('O Mural precisa ter pelo menos 1 competição selecionada!', 'erro', 3000);
          return;
        }
        rascunhoIdsCompeticoesAdmin = rascunhoIdsCompeticoesAdmin.filter((item) => item !== id);
        renderizarSeletorCompeticoesAdmin();
      });
    });
  }
}

async function confirmarCompeticoesMuralAdmin() {
  const validados = validarIdsCompeticoesMural(rascunhoIdsCompeticoesAdmin);
  if (validados.length < 1 || validados.length > 4) {
    mostrarToast('Escolha entre 1 e 4 competições para confirmar!', 'erro', 3500);
    return;
  }

  const btn = document.getElementById('btn-confirmar-competicoes-mural');
  if (btn) btn.disabled = true;

  try {
    try {
      await requisicaoApi('/partidas/competicoes-mural', {
        method: 'PUT',
        body: JSON.stringify(validados),
      });
    } catch {
      // Fallback local caso o endpoint ainda não esteja publicado
    }

    idsCompeticoesAtivasMural = [...validados];
    rascunhoIdsCompeticoesAdmin = [...validados];
    localStorage.setItem(CHAVE_STORAGE_COMPETICOES_MURAL, JSON.stringify(validados));
    sessionStorage.removeItem(CHAVE_CACHE_RODADAS_MURAL);
    paginaAtualMural = 1;

    renderizarSeletorCompeticoesAdmin();
    const nomesEscolhidos = obterCompeticoesAtivasMural()
      .map((c) => c.nome)
      .join(' • ');
    mostrarToast(`✅ Competições do Mural atualizadas: ${nomesEscolhidos}`);

    await carregarPartidasExternasHojeEAmanha();
    await importarTodasPartidasExternas(true);
    await carregarPartidasArena();
  } catch (erro) {
    mostrarToast(erro.message || 'Erro ao confirmar competições do Mural.', 'erro');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function carregarPainelAdmin() {
  const banner = document.getElementById('aviso-permissao-admin');
  const sessao = obterSessao();
  if (banner) {
    banner.innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;">
        <div>
          <h2>🛡️ Painel do Administrador (${escaparHtml(sessao?.nome || 'Admin')})</h2>
          <p>Gerencie a <strong>Carteira Casa</strong> (comissões de 5%), selecione até <strong>4 competições do Mural</strong> e credite saldo fictício nos clientes.</p>
        </div>
        <span class="badge badge-info">ADMIN: ${escaparHtml(sessao?.email || 'admin@arenapro.com')}</span>
      </div>
    `;
  }

  await carregarCompeticoesAtivasMural();
  rascunhoIdsCompeticoesAdmin = [...idsCompeticoesAtivasMural];
  renderizarSeletorCompeticoesAdmin();

  const selectUsuarioCredito = document.getElementById('credito-usuario-select');
  const tbodyUsuarios = document.getElementById('corpo-tabela-usuarios-admin');

  try {
    const [carteiraCasa, usuarios] = await Promise.all([
      requisicaoApi('/desafios/carteira-casa'),
      requisicaoApi('/usuarios?pagina=0&tamanho=100'),
    ]);

    const elSaldoCasa = document.getElementById('admin-saldo-casa');
    const elTotalLiq = document.getElementById('admin-total-liquidadas');
    if (elSaldoCasa) elSaldoCasa.textContent = formatarMoeda(carteiraCasa?.saldoTotal || 0);
    if (elTotalLiq) elTotalLiq.textContent = String(carteiraCasa?.totalApostasLiquidadas || 0);

    const listaUsuarios = Array.isArray(usuarios) ? usuarios : [];

    if (selectUsuarioCredito) {
      selectUsuarioCredito.innerHTML =
        `<option value="">Selecione um usuário para creditar saldo...</option>` +
        listaUsuarios
          .map(
            (u) =>
              `<option value="${u.id}">${escaparHtml(u.nome)} (${escaparHtml(u.email)}) — Saldo atual: ${formatarMoeda(u.saldo)}</option>`
          )
          .join('');
    }

    if (tbodyUsuarios) {
      tbodyUsuarios.innerHTML = listaUsuarios
        .map((u) => {
          const isAdm = (u.email || '').toLowerCase().startsWith('admin@');
          return `
            <tr>
              <td>#${u.id}</td>
              <td><strong>${escaparHtml(u.nome)}</strong></td>
              <td><code>${escaparHtml(u.email)}</code></td>
              <td><span class="badge ${isAdm ? 'badge-info' : 'badge-online'}">${isAdm ? 'ADMIN' : 'CLIENTE'}</span></td>
              <td class="col-direita"><strong class="destaque-verde">${formatarMoeda(u.saldo)}</strong></td>
              <td class="col-direita"><strong class="destaque-amarelo">${formatarMoeda(u.saldoRetido)}</strong></td>
            </tr>
          `;
        })
        .join('');
    }
  } catch (erro) {
    if (tbodyUsuarios) {
      tbodyUsuarios.innerHTML = `<tr><td colspan="6" class="texto-vazio">⚠️ API Quarkus offline (${escaparHtml(erro.message)}).</td></tr>`;
    }
  }
}

async function creditarSaldoAdmin(evento) {
  evento.preventDefault();
  const usuarioId = Number(document.getElementById('credito-usuario-select').value);
  const valor = Number(document.getElementById('credito-valor').value);
  if (!usuarioId) {
    mostrarToast('Selecione um usuário!', 'erro');
    return;
  }

  try {
    const atualizado = await requisicaoApi(`/usuarios/${usuarioId}/creditar-saldo`, {
      method: 'POST',
      body: JSON.stringify({ valor }),
    });
    mostrarToast(
      `Crédito de ${formatarMoeda(valor)} adicionado para ${atualizado.nome}! Novo saldo: ${formatarMoeda(atualizado.saldo)}.`
    );
    await sincronizarDadosUsuarioLogado();
    await carregarPainelAdmin();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
}

function escaparHtml(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/* ==========================================================================
   7. INICIALIZAÇÃO
   ========================================================================== */

document.addEventListener('DOMContentLoaded', async () => {
  aplicarModoVisual();

  // Navegação por abas (clicar direto em "🏟️ Mural de Partidas" sempre volta ao modo normal Desafio X1)
  document.querySelectorAll('.aba-btn').forEach((botao) => {
    botao.addEventListener('click', () => {
      if (botao.dataset.aba === 'partidas' && modoSelecaoBolaoAtivo) {
        desativarModoSelecaoBolao(true);
      }
      selecionarAba(botao.dataset.aba);
    });
  });

  // Login e Cadastro (caixa única alternável + botão mostrar/ocultar senha)
  document.getElementById('form-login')?.addEventListener('submit', realizarLogin);
  document.getElementById('form-cadastro')?.addEventListener('submit', realizarCadastro);
  document.getElementById('btn-mostrar-cadastro')?.addEventListener('click', () => alternarVisaoAuth('cadastro'));
  document.getElementById('btn-mostrar-login')?.addEventListener('click', () => alternarVisaoAuth('login'));
  document.querySelectorAll('.btn-toggle-senha').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.targetSenha);
      if (!input) return;
      const mostrando = input.type === 'text';
      input.type = mostrando ? 'password' : 'text';
      btn.textContent = mostrando ? '👁️' : '🙈';
    });
  });

  // Modal de Desafio X1
  document.getElementById('btn-fechar-modal-desafio')?.addEventListener('click', fecharModalDesafio);
  document.getElementById('btn-cancelar-modal-desafio')?.addEventListener('click', fecharModalDesafio);
  document.getElementById('form-criar-desafio')?.addEventListener('submit', enviarNovoDesafio);

  // Modal de Detalhes da Aposta
  document.getElementById('btn-fechar-modal-detalhe')?.addEventListener('click', () => {
    document.getElementById('modal-detalhe-aposta-overlay')?.classList.add('oculto');
  });

  // Botões da TheSportsDB (Modo Admin)
  document.getElementById('btn-hoje-amanha')?.addEventListener('click', async () => {
    preencherDatasHojeEAmanha();
    await carregarPartidasExternasHojeEAmanha();
  });
  document.getElementById('btn-buscar-externas')?.addEventListener('click', carregarPartidasExternasHojeEAmanha);
  document.getElementById('btn-importar-todas')?.addEventListener('click', () => importarTodasPartidasExternas(false));

  // Filtro único do Mural de Partidas (atualiza imediatamente ao trocar e volta para a página 1)
  document.getElementById('filtro-status-arena')?.addEventListener('change', () => {
    paginaAtualMural = 1;
    renderizarPartidasArena(partidasArenaCache);
  });
  document.getElementById('btn-recarregar-palpites')?.addEventListener('click', carregarMinhasApostas);
  document.getElementById('filtro-escopo-palpites')?.addEventListener('change', carregarMinhasApostas);
  document.getElementById('btn-subranking-x1')?.addEventListener('click', () => alternarModoRanking('x1'));
  document.getElementById('btn-subranking-boloes')?.addEventListener('click', () => alternarModoRanking('boloes'));

  // Painel Admin
  document.getElementById('form-creditar-saldo')?.addEventListener('submit', creditarSaldoAdmin);
  document.getElementById('btn-confirmar-competicoes-mural')?.addEventListener('click', confirmarCompeticoesMuralAdmin);
  document.getElementById('btn-recarregar-admin')?.addEventListener('click', carregarPainelAdmin);

  atualizarCabecalhoUsuario();
  preencherDatasHojeEAmanha();

  await carregarCompeticoesAtivasMural();
  await carregarPartidasExternasHojeEAmanha();
  const online = await verificarStatusApi();
  await carregarDadosIniciais(online);
  appInicializado = true;

  // Reverifica a API, convites recebidos (Desafio X1 e Bolão) e placares em tempo real automaticamente
  let contadorCiclosTempoReal = 0;
  setInterval(async () => {
    const ok = await verificarStatusApi();
    if (!ok) return;
    if (obterSessao()?.usuarioId) {
      await carregarConvitesPendentes();
    }
    contadorCiclosTempoReal++;
    if (contadorCiclosTempoReal % 60 === 0) {
      // A cada 10 minutos, reconsulta a grade de datas (eventsday.php) caso tenha virado o dia
      await carregarPartidasExternasHojeEAmanha();
    } else if (contadorCiclosTempoReal % 3 === 0) {
      // A cada 30 segundos, consulta APENAS o lookupevent.php da(s) partida(s) que está(ão) acontecendo agora
      await atualizarSomentePlacaresAoVivo();
    }
    if (contadorCiclosTempoReal % 3 === 0) {
      await importarTodasPartidasExternas(true);
      await sincronizarDadosUsuarioLogado();
      const elementoFocado = document.activeElement;
      const digitandoNoBolao =
        elementoFocado &&
        (elementoFocado.tagName === 'INPUT' || elementoFocado.tagName === 'TEXTAREA') &&
        document.getElementById('aba-boloes')?.contains(elementoFocado);
      if (!digitandoNoBolao && document.getElementById('aba-boloes')?.classList.contains('ativa')) {
        await carregarMeusBoloes();
      } else if (document.getElementById('aba-palpites')?.classList.contains('ativa')) {
        await carregarMinhasApostas();
      } else if (document.getElementById('aba-ranking')?.classList.contains('ativa')) {
        await carregarRanking();
      }
    }
  }, 10000);
  inicializarEventosBolao();
});

/* ==========================================================================
   8. FUNÇÃO BOLÃO (SELEÇÃO MÚLTIPLA ✅, PLACARES, CONVITES, RANKING E REGRAS 11-14)
   ========================================================================== */

let modoSelecaoBolaoAtivo = false;
const partidasSelecionadasBolaoIds = new Set();
let placaresCriadorBolaoTemp = {};
let boloesCache = [];
let bolaoDetalheAtualId = null;
let partidaGrandeBolaoId = null;
let placaresConvidadoTemp = {};

// 16 combinações rápidas de placar (0 a 3 x 0 a 3)
const COMBINACOES_PADRAO_BOLAO = [
  '0x0', '0x1', '0x2', '0x3',
  '1x0', '1x1', '1x2', '1x3',
  '2x0', '2x1', '2x2', '2x3',
  '3x0', '3x1', '3x2', '3x3',
];

function inicializarEventosBolao() {
  document.getElementById('btn-ativar-modo-x1')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    desativarModoSelecaoBolao(true);
    selecionarAba('partidas');
  });

  document.getElementById('btn-ativar-modo-bolao')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    ativarModoSelecaoBolao();
  });

  document.getElementById('btn-novo-bolao-atalho')?.addEventListener('click', () => {
    ativarModoSelecaoBolao();
  });

  document.getElementById('btn-sair-modo-bolao')?.addEventListener('click', () => {
    desativarModoSelecaoBolao(true);
  });

  document.getElementById('btn-confirmar-selecao-bolao')?.addEventListener('click', () => {
    abrirModalPartidasSelecionadasBolao();
  });

  document.getElementById('btn-fechar-modal-selecao-bolao')?.addEventListener('click', fecharModalSelecaoBolao);
  document.getElementById('btn-voltar-modal-selecao-bolao')?.addEventListener('click', fecharModalSelecaoBolao);
  document.getElementById('btn-salvar-bolao-ir-meus-boloes')?.addEventListener('click', salvarSelecaoEIrParaMeusBoloes);
  document.getElementById('btn-recarregar-boloes')?.addEventListener('click', carregarMeusBoloes);
}

function ativarModoSelecaoBolao() {
  const sessao = obterSessao();
  if (!sessao || !sessao.usuarioId) {
    mostrarToast('Faça login primeiro para criar um Bolão!', 'erro');
    selecionarAba('auth');
    return;
  }

  selecionarAba('partidas');
  modoSelecaoBolaoAtivo = true;
  partidasSelecionadasBolaoIds.clear();
  placaresCriadorBolaoTemp = {};

  document.getElementById('btn-ativar-modo-x1')?.classList.remove('ativo-submenu');
  document.getElementById('btn-ativar-modo-bolao')?.classList.add('ativo-submenu');
  document.getElementById('barra-modo-bolao')?.classList.remove('oculto');
  document.getElementById('barra-confirmar-selecao-bolao')?.classList.remove('oculto');
  renderizarPartidasArena(partidasArenaCache);
}

function desativarModoSelecaoBolao(reRenderizar = true) {
  modoSelecaoBolaoAtivo = false;
  partidasSelecionadasBolaoIds.clear();
  document.getElementById('btn-ativar-modo-x1')?.classList.add('ativo-submenu');
  document.getElementById('btn-ativar-modo-bolao')?.classList.remove('ativo-submenu');
  document.getElementById('barra-modo-bolao')?.classList.add('oculto');
  document.getElementById('barra-confirmar-selecao-bolao')?.classList.add('oculto');
  if (reRenderizar) {
    renderizarPartidasArena(partidasArenaCache);
  }
}

function alternarSelecaoPartidaBolao(partidaId) {
  const partida = partidasArenaCache.find((p) => Number(p.id) === Number(partidaId));
  if (!partida || partida.status === 'FINALIZADA') return;

  if (partidasSelecionadasBolaoIds.has(Number(partidaId))) {
    partidasSelecionadasBolaoIds.delete(Number(partidaId));
  } else {
    partidasSelecionadasBolaoIds.add(Number(partidaId));
  }
  renderizarPartidasArena(partidasArenaCache);
}

function fecharModalSelecaoBolao() {
  document.getElementById('modal-selecao-bolao-overlay')?.classList.add('oculto');
}

function abrirModalPartidasSelecionadasBolao() {
  if (partidasSelecionadasBolaoIds.size === 0) {
    mostrarToast('Marque ao menos uma partida com ✅ antes de clicar em Confirmar Seleção!', 'erro', 3000);
    return;
  }

  const selecionadas = partidasArenaCache.filter((p) => partidasSelecionadasBolaoIds.has(Number(p.id)));
  const container = document.getElementById('lista-vertical-selecao-bolao');
  if (!container) return;

  container.innerHTML = selecionadas
    .map((p, idx) => {
      const nomeCasa = p.timeCasa?.nome || 'Time Mandante';
      const nomeFora = p.timeFora?.nome || 'Time Visitante';
      const escudoCasa = p.timeCasa?.escudoUrl || ESCUDO_PADRAO;
      const escudoFora = p.timeFora?.escudoUrl || ESCUDO_PADRAO;
      const { data: dataBr, hora: horaBr } = extrairDataEHoraArena(p.data);
      const salvo = placaresCriadorBolaoTemp[p.id] || '';
      const [gCasa = '', gFora = ''] = salvo ? salvo.split('x') : ['', ''];

      return `
        <div class="item-vertical-bolao ${idx === 0 ? 'ativo' : ''} ${salvo ? 'preenchido' : ''}" data-item-bolao-partida="${p.id}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <div style="display:flex;align-items:center;gap:10px;">
              <img src="${escaparHtml(escudoCasa)}" class="escudo-time" style="width:34px;height:34px;" onerror="this.src='${ESCUDO_PADRAO}'" />
              <strong>${escaparHtml(nomeCasa)}</strong>
              <span class="versus-label">x</span>
              <strong>${escaparHtml(nomeFora)}</strong>
              <img src="${escaparHtml(escudoFora)}" class="escudo-time" style="width:34px;height:34px;" onerror="this.src='${ESCUDO_PADRAO}'" />
            </div>
            <span class="badge ${salvo ? 'badge-online' : 'badge-aviso'}" id="badge-placar-criador-${p.id}">
              ${salvo ? `✅ Seu Placar: ${salvo.replace('x', ' x ')}` : `📅 ${escaparHtml(dataBr)} (${escaparHtml(horaBr)}) • Clique para definir placar`}
            </span>
          </div>

          <div class="caixas-placar-bolao">
            <span style="font-size:0.84rem;font-weight:700;">${escaparHtml(nomeCasa)}</span>
            <input
              type="number"
              min="0"
              max="99"
              placeholder="0"
              value="${escaparHtml(gCasa)}"
              class="input-padrao input-gols input-criador-casa"
              data-partida-id="${p.id}"
            />
            <span class="versus-label">x</span>
            <input
              type="number"
              min="0"
              max="99"
              placeholder="0"
              value="${escaparHtml(gFora)}"
              class="input-padrao input-gols input-criador-fora"
              data-partida-id="${p.id}"
            />
            <span style="font-size:0.84rem;font-weight:700;">${escaparHtml(nomeFora)}</span>
          </div>
        </div>
      `;
    })
    .join('');

  // Ao clicar em uma partida da lista vertical, abre as 2 caixinhas de placar dela
  container.querySelectorAll('.item-vertical-bolao').forEach((item) => {
    item.addEventListener('click', (ev) => {
      if (ev.target.tagName === 'INPUT') return;
      container.querySelectorAll('.item-vertical-bolao').forEach((el) => el.classList.remove('ativo'));
      item.classList.add('ativo');
      item.querySelector('.input-criador-casa')?.focus();
    });
  });

  // Atualiza em tempo real o placar digitado nas 2 caixinhas
  const atualizarPlacarItem = (pid) => {
    const item = container.querySelector(`[data-item-bolao-partida="${pid}"]`);
    if (!item) return;
    const valCasa = item.querySelector('.input-criador-casa')?.value.trim();
    const valFora = item.querySelector('.input-criador-fora')?.value.trim();
    const badge = document.getElementById(`badge-placar-criador-${pid}`);
    if (valCasa !== '' && valFora !== '') {
      placaresCriadorBolaoTemp[pid] = `${valCasa}x${valFora}`;
      item.classList.add('preenchido');
      if (badge) {
        badge.className = 'badge badge-online';
        badge.textContent = `✅ Seu Placar: ${valCasa} x ${valFora}`;
      }
    } else {
      delete placaresCriadorBolaoTemp[pid];
      item.classList.remove('preenchido');
      if (badge) {
        badge.className = 'badge badge-aviso';
        badge.textContent = 'Preencha as 2 caixinhas de placar';
      }
    }
  };

  container.querySelectorAll('.input-criador-casa, .input-criador-fora').forEach((inp) => {
    inp.addEventListener('input', () => atualizarPlacarItem(Number(inp.dataset.partidaId)));
  });

  document.getElementById('modal-selecao-bolao-overlay')?.classList.remove('oculto');
}

async function salvarSelecaoEIrParaMeusBoloes() {
  const sessao = obterSessao();
  if (!sessao || !sessao.usuarioId) return;

  const selecionadas = partidasArenaCache.filter((p) => partidasSelecionadasBolaoIds.has(Number(p.id)));
  const faltando = [];
  const palpitesPayload = [];

  selecionadas.forEach((p) => {
    const placar = placaresCriadorBolaoTemp[p.id];
    if (!placar) {
      faltando.push(`${p.timeCasa?.nome || 'Mandante'} x ${p.timeFora?.nome || 'Visitante'}`);
    } else {
      palpitesPayload.push({ partidaId: p.id, placar });
    }
  });

  if (faltando.length > 0) {
    faltando.forEach((nomeJogo) => {
      mostrarToast(`⚠️ Você esqueceu de marcar o placar de: ${nomeJogo}`, 'erro', 3000);
    });
    return;
  }

  try {
    const criado = await requisicaoApi('/boloes', {
      method: 'POST',
      body: JSON.stringify({
        criadorId: sessao.usuarioId,
        palpites: palpitesPayload,
      }),
    });

    fecharModalSelecaoBolao();
    desativarModoSelecaoBolao(true);
    bolaoDetalheAtualId = criado.id;
    mostrarToast(`Bolão #${criado.id} criado! Agora defina o valor do bolão e convide os participantes.`);
    selecionarAba('boloes');
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
}

function renderizarBoxConvidadosHover(participantes) {
  const convidados = (participantes || []).filter((p) => p.papel !== 'CRIADOR');
  if (convidados.length === 0) {
    return `<div class="convidados-hover-wrapper"><span>Nenhum convidado adicionado ainda (clique no bolão para convidar)</span></div>`;
  }

  const primeirosDois = convidados
    .slice(0, 2)
    .map((p) => `${p.usuario?.email || p.usuario?.nome} (${p.status})`)
    .join(', ');
  const extras = convidados.length > 2 ? ` +${convidados.length - 2} (passe o mouse para ver todos)` : '';

  const todosHtml = convidados
    .map(
      (p) =>
        `<div style="display:flex;justify-content:space-between;gap:8px;">
          <span>👤 ${escaparHtml(p.usuario?.nome)} (<code>${escaparHtml(p.usuario?.email)}</code>)</span>
          <span class="badge ${p.status === 'CONFIRMADO' || p.status === 'ACEITO' ? 'badge-online' : 'badge-aviso'}">${p.status}</span>
        </div>`
    )
    .join('');

  return `
    <div class="convidados-hover-wrapper" title="Passe o mouse para ver todos os usuários convidados">
      <div class="convidados-resumo">
        <span>📨 <strong>Convidados (${convidados.length}):</strong> ${escaparHtml(primeirosDois)}${escaparHtml(extras)}</span>
      </div>
      <div class="convidados-lista-completa">
        ${todosHtml}
      </div>
    </div>
  `;
}

async function carregarMeusBoloes() {
  const container = document.getElementById('lista-meus-boloes');
  const areaDetalhe = document.getElementById('area-bolao-detalhe');
  if (!container) return [];

  const sessao = obterSessao();
  if (!sessao || !sessao.usuarioId) {
    container.innerHTML = `
      <div class="texto-vazio">
        <p style="margin-bottom: 12px;">🔐 Entre na sua conta para acessar <strong>Meus Bolões</strong>.</p>
        <button type="button" id="btn-ir-login-boloes" class="btn btn-primario">Entrar / Criar Conta</button>
      </div>
    `;
    document.getElementById('btn-ir-login-boloes')?.addEventListener('click', () => selecionarAba('auth'));
    areaDetalhe?.classList.add('oculto');
    return [];
  }

  await sincronizarDadosUsuarioLogado();

  try {
    const query = ehAdmin() ? '' : `?usuarioId=${encodeURIComponent(sessao.usuarioId)}`;
    const lista = await requisicaoApi(`/boloes${query}`);
    boloesCache = Array.isArray(lista) ? lista : [];
    renderizarListaMeusBoloes(boloesCache);

    if (bolaoDetalheAtualId) {
      const existe = boloesCache.find((b) => Number(b.id) === Number(bolaoDetalheAtualId));
      if (existe) {
        await renderizarDetalheBolao(existe);
      } else {
        areaDetalhe?.classList.add('oculto');
      }
    }
    return boloesCache;
  } catch (erro) {
    container.innerHTML = `<p class="texto-vazio">⚠️ Erro ao carregar bolões: ${escaparHtml(erro.message)}</p>`;
    return [];
  }
}

function renderizarListaMeusBoloes(boloes) {
  const container = document.getElementById('lista-meus-boloes');
  if (!container) return;

  if (!boloes || boloes.length === 0) {
    container.innerHTML = `
      <p class="texto-vazio">
        🎲 Nenhum bolão encontrado. Passe o mouse em <strong>"🏟️ Mural de Partidas"</strong> ➔ clique em <strong>"🎲 Bolão"</strong> para selecionar as partidas!
      </p>
    `;
    return;
  }

  const sessao = obterSessao();

  container.innerHTML = boloes
    .map((b) => {
      const souCriador = sessao && Number(b.criador?.id) === Number(sessao.usuarioId);
      const minhaPart = (b.participantes || []).find((p) => Number(p.usuario?.id) === Number(sessao?.usuarioId));
      const qtdJogos = (b.partidas || []).length;
      const ativos = (b.participantes || []).filter(
        (p) => p.status === 'ACEITO' || p.status === 'CONFIRMADO'
      );
      const poteAtual = ativos.length * Number(b.valorCota || 0);

      let badgeStatus = `<span class="badge badge-aviso">${b.status}</span>`;
      if (b.status === 'ABERTO') {
        badgeStatus = `<span class="badge badge-info">🟢 ABERTO (${qtdJogos} Jogos)</span>`;
      } else if (b.status === 'FINALIZADO') {
        badgeStatus = `<span class="badge badge-online">🏆 FINALIZADO (Vencedor: ${escaparHtml(b.vencedor?.nome || '-')})</span>`;
      } else if (b.status === 'CANCELADO') {
        badgeStatus = `<span class="badge badge-offline">🚫 CANCELADO</span>`;
      }

      let rotuloAcao = '🔍 Abrir Bolão & Ranking';
      if (souCriador && b.status === 'RASCUNHO') {
        rotuloAcao = '⚙️ Definir Valor e Convidar Usuários';
      } else if (minhaPart && minhaPart.status === 'PENDENTE') {
        rotuloAcao = '🔔 Ver Card de Aceite do Bolão';
      } else if (minhaPart && minhaPart.status === 'ACEITO') {
        rotuloAcao = '🎯 Escolher Placares e Confirmar Aposta';
      }

      return `
        <article class="card-partida card-partida-clicavel" data-card-bolao-id="${b.id}">
          <div class="card-partida-topo">
            <span class="liga-tag">Bolão #${b.id} • Criador: ${escaparHtml(b.criador?.nome)}</span>
            ${badgeStatus}
          </div>

          <div class="comparativo-placares">
            <div class="caixa-placar-info">
              <span>💰 Valor por Pessoa</span>
              <strong class="destaque-verde">${formatarMoeda(b.valorCota)}</strong>
            </div>
            <div class="caixa-placar-info">
              <span>🏆 Pote (90% Vencedor / 10% Casa)</span>
              <strong class="destaque-azul">${formatarMoeda(poteAtual)}</strong>
            </div>
          </div>

          ${renderizarBoxConvidadosHover(b.participantes)}

          <div class="card-partida-rodape">
            <button type="button" class="btn btn-primario btn-bloco btn-abrir-bolao" data-bolao-id="${b.id}">
              ${rotuloAcao}
            </button>
          </div>
        </article>
      `;
    })
    .join('');

  container.querySelectorAll('[data-card-bolao-id]').forEach((card) => {
    card.addEventListener('click', () => {
      const id = Number(card.dataset.cardBolaoId);
      const bolao = boloesCache.find((x) => Number(x.id) === id);
      if (bolao) {
        bolaoDetalheAtualId = bolao.id;
        renderizarDetalheBolao(bolao);
      }
    });
  });
}

async function renderizarDetalheBolao(bolao) {
  const area = document.getElementById('area-bolao-detalhe');
  if (!area) return;
  area.classList.remove('oculto');

  const sessao = obterSessao();
  const souCriador = sessao && Number(bolao.criador?.id) === Number(sessao.usuarioId);
  const minhaPart = (bolao.participantes || []).find((p) => Number(p.usuario?.id) === Number(sessao?.usuarioId));
  const partidas = (bolao.partidas || []).map((bp) => bp.partida).filter(Boolean);

  // 1) Se for CONVIDADO com status PENDENTE -> Passo 7: Card de Aceite com todas as partidas de cima para baixo, valor e Aceitar/Recusar
  if (minhaPart && minhaPart.status === 'PENDENTE' && bolao.status === 'ABERTO') {
    const listaJogosHtml = partidas
      .map((p, idx) => {
        const nomeCasa = p.timeCasa?.nome || 'Time Casa';
        const nomeFora = p.timeFora?.nome || 'Time Fora';
        const escudoCasa = p.timeCasa?.escudoUrl || ESCUDO_PADRAO;
        const escudoFora = p.timeFora?.escudoUrl || ESCUDO_PADRAO;
        const { placarExibicao } = obterEstadoTempoRealPartida(p);
        const { data: dBr, hora: hBr } = extrairDataEHoraArena(p.data);
        return `
          <div class="item-vertical-bolao" style="cursor:default;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px;">
              <span class="liga-tag">Jogo ${idx + 1} • Partida #${p.id}</span>
              <span class="badge badge-info">📅 ${escaparHtml(dBr)} (${escaparHtml(hBr)})</span>
            </div>
            <div class="confronto">
              <div class="time-bloco">
                <img src="${escaparHtml(escudoCasa)}" alt="${escaparHtml(nomeCasa)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
                <span class="nome-time">${escaparHtml(nomeCasa)}</span>
              </div>
              <div class="placar-central">
                <span class="placar-numero">${escaparHtml(placarExibicao)}</span>
                <span class="versus-label">📅 ${escaparHtml(dBr)}</span>
                <span class="horario-partida">🕒 ${escaparHtml(hBr)}</span>
              </div>
              <div class="time-bloco">
                <img src="${escaparHtml(escudoFora)}" alt="${escaparHtml(nomeFora)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
                <span class="nome-time">${escaparHtml(nomeFora)}</span>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    area.innerHTML = `
      <div class="painel-card painel-convites">
        <h2>🔔 Card de Aceite do Bolão #${bolao.id} (Criado por ${escaparHtml(bolao.criador?.nome)})</h2>
        <p>Confira todas as partidas deste bolão de cima para baixo (role com o mouse para ver todas):</p>
        <div class="lista-vertical-bolao" style="max-height:260px;">
          ${listaJogosHtml}
        </div>
        <div style="margin-top:16px;padding:14px;background:rgba(15,23,42,0.75);border-radius:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
          <div>
            <span style="font-size:0.85rem;color:var(--texto-secundario);">Valor de Entrada do Bolão:</span>
            <strong class="destaque-verde" style="font-size:1.35rem;margin-left:8px;">${formatarMoeda(bolao.valorCota)}</strong>
          </div>
          <div style="display:flex;gap:10px;">
            <button type="button" id="btn-aceitar-convite-bolao" class="btn btn-primario">
              ✅ Aceitar Bolão (Reter ${formatarMoeda(bolao.valorCota)})
            </button>
            <button type="button" id="btn-recusar-convite-bolao" class="btn btn-perigo">
              ❌ Recusar
            </button>
          </div>
        </div>
      </div>
    `;

    document.getElementById('btn-aceitar-convite-bolao')?.addEventListener('click', async () => {
      try {
        const atualizado = await requisicaoApi(`/boloes/${bolao.id}/aceitar`, {
          method: 'POST',
          body: JSON.stringify({ usuarioId: sessao.usuarioId }),
        });
        placaresConvidadoTemp = {};
        partidaGrandeBolaoId = partidas[0]?.id || null;
        mostrarToast(`Você aceitou o Bolão #${bolao.id}! Agora clique em cada partida para escolher seus placares.`);
        await carregarMeusBoloes();
        await renderizarDetalheBolao(atualizado);
      } catch (erro) {
        mostrarToast(erro.message, 'erro');
      }
    });

    document.getElementById('btn-recusar-convite-bolao')?.addEventListener('click', async () => {
      try {
        await requisicaoApi(`/boloes/${bolao.id}/recusar`, {
          method: 'POST',
          body: JSON.stringify({ usuarioId: sessao.usuarioId }),
        });
        mostrarToast(`Convite do Bolão #${bolao.id} recusado.`);
        await carregarMeusBoloes();
      } catch (erro) {
        mostrarToast(erro.message, 'erro');
      }
    });
    return;
  }

  // 2) Se for CONVIDADO com status ACEITO (Passos 8 e 9): clicar numa partida abre ela GRANDE com combinações riscadas à esquerda e livres à direita + botão amarelo Confirmar Aposta
  if (minhaPart && minhaPart.status === 'ACEITO' && bolao.status === 'ABERTO') {
    if (!partidaGrandeBolaoId && partidas.length > 0) {
      partidaGrandeBolaoId = partidas[0].id;
    }
    const partidaEmFoco = partidas.find((p) => Number(p.id) === Number(partidaGrandeBolaoId)) || partidas[0];
    const htmlPalcoGrande = montarPalcoGrandePartidaBolao(bolao, partidaEmFoco, sessao.usuarioId);

    const listaPartidasNavegacao = partidas
      .map((p, idx) => {
        const marcado = placaresConvidadoTemp[p.id];
        const emFoco = Number(p.id) === Number(partidaEmFoco?.id);
        return `
          <div class="item-vertical-bolao ${emFoco ? 'ativo' : ''}" data-nav-partida-bolao="${p.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <strong>${idx + 1}. ${escaparHtml(p.timeCasa?.nome)} x ${escaparHtml(p.timeFora?.nome)}</strong>
              <span class="badge ${marcado ? 'badge-online' : 'badge-aviso'}">
                ${marcado ? `✅ Marcado: ${marcado.replace('x', ' x ')}` : '⏳ Clique para abrir grande e escolher'}
              </span>
            </div>
          </div>
        `;
      })
      .join('');

    area.innerHTML = `
      <div class="painel-card">
        <div class="cabecalho-secao">
          <div>
            <h2>🎯 Escolha seus Placares no Bolão #${bolao.id}</h2>
            <p>Clique em cada partida abaixo para abri-la grande na tela. À esquerda aparecem riscadas as combinações já jogadas e à direita as combinações disponíveis.</p>
          </div>
          <button type="button" id="btn-desistir-bolao-aceito" class="btn btn-perigo btn-pequeno">
            🏳️ Desistir do Bolão (Multa de 20%)
          </button>
        </div>

        ${htmlPalcoGrande}

        <h3 style="font-size:1rem;margin-top:14px;">Lista de Todas as Partidas do Bolão (${partidas.length}):</h3>
        <div class="lista-vertical-bolao">
          ${listaPartidasNavegacao}
        </div>

        <div style="display:flex;justify-content:center;margin-top:20px;">
          <button type="button" id="btn-confirmar-aposta-bolao" class="btn-amarelo-confirmar">
            Confirmar Aposta
          </button>
        </div>
      </div>
    `;

    vincularEventosPalcoGrandeEConfirmacao(bolao, partidas);
    return;
  }

  // 3) Visão do Bolão (Passo 6: configurar valor apenas na criação/rascunho; depois que já tem valor e nenhuma partida começou, exibe somente "Convidar mais participantes")
  const nenhumaPartidaIniciadaComGolOuEncerrada = !partidas.some((p) => {
    if (p.status === 'FINALIZADA') return true;
    if (p.placar && p.placar.trim() !== '' && p.placar.trim() !== '0x0') return true;
    return false;
  });

  let blocoConfigCriador = '';
  if (souCriador && bolao.status === 'RASCUNHO') {
    blocoConfigCriador = `
      <div class="bloco-detalhe-x1" style="border-color:#eab308;margin-bottom:18px;">
        <h3 style="font-size:1.05rem;margin-bottom:8px;">⚙️ Definir Valor Inicial do Bolão &amp; Convidar Participantes</h3>
        <form id="form-configurar-bolao" class="formulario" style="margin-top:8px;">
          <div class="grade-dupla">
            <div class="campo-form">
              <label for="bolao-input-valor">Valor do Bolão por Participante (R$)</label>
              <input type="number" id="bolao-input-valor" class="input-padrao" min="1" step="0.01" value="50.00" required />
            </div>
            <div class="campo-form">
              <label for="bolao-input-emails">E-mails dos Usuários Convidados (separe por vírgula)</label>
              <input type="text" id="bolao-input-emails" list="lista-emails-sugeridos" class="input-padrao" value="" placeholder="usuario1@gmail.com , usuario2@gmail.com" required />
            </div>
          </div>
          <button type="submit" class="btn btn-primario">📨 Inicializar Valor e Enviar Convites do Bolão</button>
        </form>
      </div>
    `;
  } else if (souCriador && bolao.status === 'ABERTO' && nenhumaPartidaIniciadaComGolOuEncerrada) {
    blocoConfigCriador = `
      <div class="bloco-detalhe-x1" style="border-color:#eab308;margin-bottom:18px;">
        <h3 style="font-size:1.05rem;margin-bottom:8px;">📨 Convidar mais participantes</h3>
        <form id="form-configurar-bolao" class="formulario" style="margin-top:8px;">
          <input type="hidden" id="bolao-input-valor" value="${Number(bolao.valorCota).toFixed(2)}" />
          <div class="campo-form">
            <label for="bolao-input-emails">E-mails dos Novos Convidados (separe por vírgula)</label>
            <input type="text" id="bolao-input-emails" list="lista-emails-sugeridos" class="input-padrao" value="" placeholder="usuario1@gmail.com , usuario2@gmail.com" required />
          </div>
          <button type="submit" class="btn btn-primario">📨 Convidar mais participantes</button>
        </form>
      </div>
    `;
  }

  // Verifica se o criador pode cancelar (Regra 11) ou se o convidado pode desistir com multa de 20% (Regra 13)
  let botaoCancelamentoOuDesistencia = '';
  if (bolao.status !== 'FINALIZADO' && bolao.status !== 'CANCELADO') {
    if (souCriador) {
      botaoCancelamentoOuDesistencia = `
        <button type="button" id="btn-cancelar-bolao-criador" class="btn btn-perigo btn-pequeno">
          🚫 Cancelar Bolão (Só se ninguém aceitou ou todos desistiram)
        </button>
      `;
    } else if (minhaPart && (minhaPart.status === 'ACEITO' || minhaPart.status === 'CONFIRMADO')) {
      botaoCancelamentoOuDesistencia = `
        <button type="button" id="btn-desistir-bolao-confirmado" class="btn btn-perigo btn-pequeno">
          🏳️ Desistir do Bolão (Devolve 80% / Multa 20%)
        </button>
      `;
    }
  }

  // Lista de todas as partidas daquele bolão (esquerda/centro) — com a caixinha visual de confronto igual ao Mural
  const listaPartidasConfirmadasHtml = partidas
    .map((p, idx) => {
      const nomeCasa = p.timeCasa?.nome || 'Time Casa';
      const nomeFora = p.timeFora?.nome || 'Time Fora';
      const escudoCasa = p.timeCasa?.escudoUrl || ESCUDO_PADRAO;
      const escudoFora = p.timeFora?.escudoUrl || ESCUDO_PADRAO;
      const { placarExibicao, aoVivo, finalizada, faseAoVivo } = obterEstadoTempoRealPartida(p);
      const meuPalpiteObj = (bolao.palpites || []).find(
        (pal) => Number(pal.partida?.id) === Number(p.id) && Number(pal.usuario?.id) === Number(sessao?.usuarioId)
      );
      const todosPalpitesJogo = (bolao.palpites || []).filter((pal) => Number(pal.partida?.id) === Number(p.id));
      const { data: dBr, hora: hBr } = extrairDataEHoraArena(p.data);

      const rotuloAoVivo = faseAoVivo ? `🔴 AO VIVO • ${escaparHtml(faseAoVivo)}` : '🔴 AO VIVO';
      const badgeStatusJogo = finalizada
        ? `<span class="badge badge-online">✅ FINALIZADA</span>`
        : aoVivo
        ? `<span class="badge badge-aovivo">${rotuloAoVivo}</span>`
        : `<span class="badge badge-aviso">📅 ${escaparHtml(dBr)} (${escaparHtml(hBr)})</span>`;

      return `
        <div class="item-vertical-bolao" style="cursor:default;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
            <strong>${idx + 1}. ${escaparHtml(nomeCasa)} x ${escaparHtml(nomeFora)}</strong>
            ${badgeStatusJogo}
          </div>

          <div class="confronto" style="margin: 8px 0;">
            <div class="time-bloco">
              <img src="${escaparHtml(escudoCasa)}" alt="${escaparHtml(nomeCasa)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
              <span class="nome-time">${escaparHtml(nomeCasa)}</span>
            </div>

            <div class="placar-central">
              <span class="placar-numero">${escaparHtml(placarExibicao)}</span>
              <span class="versus-label">📅 ${escaparHtml(dBr)}</span>
              <span class="horario-partida">🕒 ${escaparHtml(hBr)}</span>
            </div>

            <div class="time-bloco">
              <img src="${escaparHtml(escudoFora)}" alt="${escaparHtml(nomeFora)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
              <span class="nome-time">${escaparHtml(nomeFora)}</span>
            </div>
          </div>

          <div style="margin-top:8px;font-size:0.86rem;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;">
            <span>🎯 Seu Palpite: <strong class="destaque-verde">${escaparHtml(meuPalpiteObj?.placarPrevisto ? meuPalpiteObj.placarPrevisto.replace('x', ' x ') : '-')}</strong></span>
            <span>Pontos ganhos: <strong class="destaque-azul">${meuPalpiteObj?.pontosObtidos ?? 0} pts</strong></span>
          </div>
        </div>
      `;
    })
    .join('');

  // Ranking exclusivo daquele bolão na lateral direita (de cima para baixo — jogadores com mesma pontuação têm a mesma posição)
  const participantesAtivosOrdenados = [...(bolao.participantes || [])]
    .filter((p) => p.status === 'CONFIRMADO' || p.status === 'ACEITO')
    .sort((a, b) => Number(b.pontosTotais || 0) - Number(a.pontosTotais || 0));

  const medalhasPosicao = { 1: '🥇 1º', 2: '🥈 2º', 3: '🥉 3º' };
  let posicaoRankingBolao = 1;
  let pontuacaoAnteriorBolao = null;

  const rankingBolaoLateralHtml = participantesAtivosOrdenados
    .map((p) => {
      const pts = Number(p.pontosTotais || 0);
      if (pontuacaoAnteriorBolao !== null && pts < pontuacaoAnteriorBolao) {
        posicaoRankingBolao++;
      }
      pontuacaoAnteriorBolao = pts;
      const pos = medalhasPosicao[posicaoRankingBolao] || `${posicaoRankingBolao}º`;
      return `
        <div class="item-ranking-bolao">
          <div>
            <strong>${pos} — ${escaparHtml(p.usuario?.nome)}</strong>
            <div style="font-size:0.75rem;color:var(--texto-secundario);">${escaparHtml(p.usuario?.email)}</div>
          </div>
          <span class="pontos-pill">${pts} pts</span>
        </div>
      `;
    })
    .join('');

  const poteTotal = participantesAtivosOrdenados.length * Number(bolao.valorCota || 0);
  const comissao10 = poteTotal * 0.1;
  const premio90 = poteTotal - comissao10;

  area.innerHTML = `
    <div class="painel-card">
      <div class="cabecalho-secao">
        <div>
          <h2>🎲 Detalhes do Bolão #${bolao.id} — Status: ${bolao.status}</h2>
          <p>Valor por participante: <strong>${formatarMoeda(bolao.valorCota)}</strong> • Pote Total: <strong>${formatarMoeda(poteTotal)}</strong> (Prêmio Vencedor 90%: <strong class="destaque-verde">${formatarMoeda(premio90)}</strong> | Comissão da Casa 10%: <strong class="destaque-amarelo">${formatarMoeda(comissao10)}</strong>)</p>
        </div>
        ${botaoCancelamentoOuDesistencia}
      </div>

      ${blocoConfigCriador}
      ${renderizarBoxConvidadosHover(bolao.participantes)}

      <div class="layout-bolao-ranking-lateral">
        <div>
          <h3 style="font-size:1.05rem;margin-bottom:10px;">🏟️ Partidas deste Bolão (${partidas.length})</h3>
          <div class="lista-vertical-bolao" style="max-height:none;">
            ${listaPartidasConfirmadasHtml}
          </div>
        </div>

        <aside class="lateral-direita-ranking-bolao">
          <h3 style="font-size:1.05rem;">🏆 Ranking do Bolão #${bolao.id}</h3>
          <p style="font-size:0.8rem;color:var(--texto-secundario);margin-bottom:6px;">Classificação de cima para baixo por pontos acumulados nos jogos do bolão:</p>
          ${rankingBolaoLateralHtml || '<p class="texto-vazio">Nenhum participante ativo.</p>'}
        </aside>
      </div>
    </div>
  `;

  document.getElementById('form-configurar-bolao')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const valorCota = Number(document.getElementById('bolao-input-valor').value);
    const bruto = document.getElementById('bolao-input-emails').value;
    const emailsConvidados = bruto
      .split(/[,;\s]+/)
      .map((e) => e.trim())
      .filter(Boolean);

    try {
      const atualizado = await requisicaoApi(`/boloes/${bolao.id}/configurar`, {
        method: 'POST',
        body: JSON.stringify({
          usuarioId: sessao.usuarioId,
          valorCota,
          emailsConvidados,
        }),
      });
      mostrarToast(
        `📨 Convite(s) do Bolão #${bolao.id} enviado(s) com sucesso para ${emailsConvidados.join(', ')} (Valor: ${formatarMoeda(valorCota)})!`,
        'sucesso',
        8000
      );
      await carregarMeusBoloes();
      await renderizarDetalheBolao(atualizado);
    } catch (erro) {
      mostrarToast(erro.message, 'erro');
    }
  });

  document.getElementById('btn-cancelar-bolao-criador')?.addEventListener('click', async () => {
    try {
      await requisicaoApi(`/boloes/${bolao.id}/cancelar`, {
        method: 'POST',
        body: JSON.stringify({ usuarioId: sessao.usuarioId }),
      });
      mostrarToast(`Bolão #${bolao.id} cancelado e valor estornado para sua conta!`);
      await carregarMeusBoloes();
    } catch (erro) {
      mostrarToast(erro.message, 'erro');
    }
  });

  document.getElementById('btn-desistir-bolao-confirmado')?.addEventListener('click', async () => {
    await executarDesistenciaBolao(bolao.id, sessao.usuarioId);
  });
}

function montarPalcoGrandePartidaBolao(bolao, partida) {
  if (!partida) return '';
  const nomeCasa = partida.timeCasa?.nome || 'Time Mandante';
  const nomeFora = partida.timeFora?.nome || 'Time Visitante';
  const escudoCasa = partida.timeCasa?.escudoUrl || ESCUDO_PADRAO;
  const escudoFora = partida.timeFora?.escudoUrl || ESCUDO_PADRAO;

  const salvo = placaresConvidadoTemp[partida.id] || '';
  const [gCasa = '', gFora = ''] = salvo ? salvo.split('x') : ['', ''];

  return `
    <div class="palco-grande-bolao">
      <!-- Partida Grande na Tela -->
      <div class="card-central-grande">
        <span class="badge badge-aviso">PARTIDA EM DESTAQUE • #${partida.id}</span>
        <div style="display:flex;align-items:center;justify-content:center;gap:18px;flex-wrap:wrap;">
          <div class="time-bloco">
            <img src="${escaparHtml(escudoCasa)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
            <span class="nome-time">${escaparHtml(nomeCasa)}</span>
          </div>
          <div class="placar-inputs">
            <input type="number" min="0" max="99" id="input-grande-casa" value="${escaparHtml(gCasa)}" placeholder="0" class="input-padrao input-gols" style="width:64px;font-size:1.25rem;" />
            <span class="versus-label" style="font-size:1.1rem;">X</span>
            <input type="number" min="0" max="99" id="input-grande-fora" value="${escaparHtml(gFora)}" placeholder="0" class="input-padrao input-gols" style="width:64px;font-size:1.25rem;" />
          </div>
          <div class="time-bloco">
            <img src="${escaparHtml(escudoFora)}" class="escudo-time" onerror="this.src='${ESCUDO_PADRAO}'" />
            <span class="nome-time">${escaparHtml(nomeFora)}</span>
          </div>
        </div>
        <small style="color:var(--texto-secundario);">Clique em uma das 16 combinações à direita (0 a 3 x 0 a 3) ou digite manualmente nas caixinhas acima.</small>
      </div>

      <!-- Lado Direito: 16 Combinações (0 a 3 x 0 a 3) -->
      <div class="coluna-combinacoes">
        <strong style="font-size:0.86rem;color:#34d399;">🎯 Combinações Rápidas (0 a 3 x 0 a 3)</strong>
        <small style="font-size:0.75rem;color:var(--texto-secundario);">Clique em um placar abaixo para preencher automaticamente:</small>
        <div class="grade-16-combinacoes">
          ${COMBINACOES_PADRAO_BOLAO
            .map(
              (c) =>
                `<button type="button" class="pill-placar-livre ${salvo === c ? 'selecionado' : ''}" data-combinacao-livre="${c}">${escaparHtml(c.replace('x', ' x '))}</button>`
            )
            .join('')}
        </div>
      </div>
    </div>
  `;
}

function vincularEventosPalcoGrandeEConfirmacao(bolao, partidas) {
  const sessao = obterSessao();
  const partidaEmFoco = partidas.find((p) => Number(p.id) === Number(partidaGrandeBolaoId)) || partidas[0];

  const salvarInputsAtuais = () => {
    if (!partidaEmFoco) return;
    const c = document.getElementById('input-grande-casa')?.value.trim();
    const f = document.getElementById('input-grande-fora')?.value.trim();
    if (c !== '' && f !== '') {
      placaresConvidadoTemp[partidaEmFoco.id] = `${c}x${f}`;
    } else {
      delete placaresConvidadoTemp[partidaEmFoco.id];
    }
  };

  document.getElementById('input-grande-casa')?.addEventListener('input', salvarInputsAtuais);
  document.getElementById('input-grande-fora')?.addEventListener('input', salvarInputsAtuais);

  document.querySelectorAll('[data-combinacao-livre]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const comb = btn.dataset.combinacaoLivre;
      if (!comb || !partidaEmFoco) return;
      placaresConvidadoTemp[partidaEmFoco.id] = comb;
      renderizarDetalheBolao(bolao);
    });
  });

  document.querySelectorAll('[data-nav-partida-bolao]').forEach((item) => {
    item.addEventListener('click', () => {
      salvarInputsAtuais();
      partidaGrandeBolaoId = Number(item.dataset.navPartidaBolao);
      renderizarDetalheBolao(bolao);
    });
  });

  document.getElementById('btn-desistir-bolao-aceito')?.addEventListener('click', async () => {
    await executarDesistenciaBolao(bolao.id, sessao.usuarioId);
  });

  // Passo 9: Botão amarelo "Confirmar Aposta" — alerta de 3 segundos no canto direito para cada partida esquecida
  document.getElementById('btn-confirmar-aposta-bolao')?.addEventListener('click', async () => {
    salvarInputsAtuais();
    const esquecidas = [];
    const payload = [];

    partidas.forEach((p) => {
      const placar = placaresConvidadoTemp[p.id];
      if (!placar) {
        esquecidas.push(`${p.timeCasa?.nome || 'Mandante'} x ${p.timeFora?.nome || 'Visitante'}`);
      } else {
        payload.push({ partidaId: p.id, placar });
      }
    });

    if (esquecidas.length > 0) {
      esquecidas.forEach((jogo) => {
        mostrarToast(`⚠️ Você esqueceu de marcar um resultado na partida: ${jogo}`, 'erro', 3000);
      });
      return;
    }

    try {
      const confirmado = await requisicaoApi(`/boloes/${bolao.id}/confirmar-aposta`, {
        method: 'POST',
        body: JSON.stringify({
          usuarioId: sessao.usuarioId,
          palpites: payload,
        }),
      });
      mostrarToast(`Aposta confirmada no Bolão #${bolao.id}! Confira as partidas e o ranking na lateral direita.`);
      await carregarMeusBoloes();
      await renderizarDetalheBolao(confirmado);
    } catch (erro) {
      mostrarToast(erro.message, 'erro');
    }
  });
}

async function executarDesistenciaBolao(bolaoId, usuarioId) {
  try {
    await requisicaoApi(`/boloes/${bolaoId}/desistir`, {
      method: 'POST',
      body: JSON.stringify({ usuarioId }),
    });
    mostrarToast(
      `Você desistiu do Bolão #${bolaoId}. O valor foi devolvido para sua conta com desconto da penalidade de 20% (enviada à Carteira Casa).`
    );
    await carregarMeusBoloes();
  } catch (erro) {
    mostrarToast(erro.message, 'erro');
  }
}
