const express = require('express');
const path = require('path');

const app = express();
const router = express.Router();
const PORT = process.env.PORT || 4000;
const BASE_URL = 'https://dummyjson.com';


class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Consome a API externa tratando response.ok / response.status
async function buscarNaApi(caminho) {
  let response;
  try {
    response = await fetch(`${BASE_URL}${caminho}`);
  } catch (e) {
    throw new HttpError(503, 'Não foi possível conectar à API externa.');
  }

  if (!response.ok) {
    if (response.status === 404) {
      throw new HttpError(404, 'Recurso não encontrado na API externa.');
    }
    throw new HttpError(502, `A API externa respondeu com status ${response.status}.`);
  }

  try {
    return await response.json();
  } catch (e) {
    throw new HttpError(502, 'Resposta inválida da API externa.');
  }
}

// Retorna apenas os atributos solicitados
function mapearProduto(p) {
  return {
    id: p.id,
    titulo: p.title,
    descricao: p.description,
    preco: p.price,
    categoria: p.category,
    estoque: p.stock,
    imagem: p.thumbnail,
  };
}

function inteiroPositivo(valor) {
  return /^\d+$/.test(String(valor)) && Number(valor) > 0;
}

// Valida e normaliza page, limit, ordenar e ordem
function validarParametros(query) {
  const { page = '1', limit = '10', ordenar, ordem = 'asc' } = query;

  if (!inteiroPositivo(page)) {
    throw new HttpError(400, 'O parâmetro "page" deve ser um inteiro maior que 0.');
  }
  if (!inteiroPositivo(limit) || Number(limit) > 100) {
    throw new HttpError(400, 'O parâmetro "limit" deve ser um inteiro entre 1 e 100.');
  }
  if (ordenar !== undefined && !['titulo', 'preco'].includes(ordenar)) {
    throw new HttpError(400, 'O parâmetro "ordenar" deve ser "titulo" ou "preco".');
  }
  if (!['asc', 'desc'].includes(ordem)) {
    throw new HttpError(400, 'O parâmetro "ordem" deve ser "asc" ou "desc".');
  }

  return { page: Number(page), limit: Number(limit), ordenar, ordem };
}

function textoObrigatorio(valor, nomeParametro) {
  if (typeof valor !== 'string' || valor.trim() === '') {
    throw new HttpError(400, `O parâmetro "${nomeParametro}" é obrigatório e não pode ser vazio.`);
  }
  return valor.trim();
}

async function listarCategorias() {
  return await buscarNaApi('/products/category-list');
}

// Monta a lista de produtos combinando categoria + nome, ordena e pagina
async function consultarProdutos({ categoria, nome, page, limit, ordenar, ordem }) {
  let dados;

  if (categoria) {
    const categorias = await listarCategorias();
    if (!categorias.includes(categoria)) {
      throw new HttpError(404, `Categoria "${categoria}" não encontrada.`);
    }
    dados = await buscarNaApi(`/products/category/${encodeURIComponent(categoria)}?limit=0`);
  } else if (nome) {
    dados = await buscarNaApi(`/products/search?q=${encodeURIComponent(nome)}&limit=0`);
  } else {
    dados = await buscarNaApi('/products?limit=0');
  }

  let produtos = dados.products.map(mapearProduto);

  // Categoria + nome juntos: a API não combina os dois, então filtrei aqui
  if (categoria && nome) {
    const termo = nome.toLowerCase();
    produtos = produtos.filter((p) => p.titulo.toLowerCase().includes(termo));
  }

  // Ordenação
  if (ordenar) {
    const fator = ordem === 'desc' ? -1 : 1;
    produtos.sort((a, b) =>
      ordenar === 'preco'
        ? (a.preco - b.preco) * fator
        : a.titulo.localeCompare(b.titulo) * fator
    );
  }

  // Paginação
  const totalItens = produtos.length;
  const totalPaginas = Math.ceil(totalItens / limit);
  const inicio = (page - 1) * limit;
  const pagina = produtos.slice(inicio, inicio + limit);

  return {
    paginacao: {
      paginaAtual: page,
      limite: limit,
      totalItens,
      totalPaginas,
      temProximaPagina: page < totalPaginas,
      temPaginaAnterior: page > 1 && totalPaginas > 0,
    },
    filtros: {
      categoria: categoria || null,
      nome: nome || null,
      ordenar: ordenar || null,
      ordem: ordenar ? ordem : null,
    },
    produtos: pagina,
  };
}

// Encapsula try/catch das rotas
const tratar = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (e) {
    const status = e.status || 500;
    if (!e.status) console.error(e);
    res.status(status).json({ erro: e.status ? e.message : 'Erro interno do servidor.' });
  }
};


// Rotas

// GET /api/categorias
router.get('/categorias', tratar(async (req, res) => {
  const categorias = await listarCategorias();
  res.status(200).json({ total: categorias.length, categorias });
}));

// GET /api/produtos
router.get('/produtos/buscar', tratar(async (req, res) => {
  const nome = textoObrigatorio(req.query.nome, 'nome');
  const params = validarParametros(req.query);
  const categoria = req.query.categoria ? String(req.query.categoria).trim() : undefined;

  const resultado = await consultarProdutos({ ...params, nome, categoria });

  if (resultado.paginacao.totalItens === 0) {
    return res.status(404).json({ mensagem: `Nenhum produto encontrado para "${nome}".`, ...resultado });
  }
  res.status(200).json(resultado);
}));

// GET /api/produtos/:id
router.get('/produtos/:id', tratar(async (req, res) => {
  const { id } = req.params;
  if (!inteiroPositivo(id)) {
    throw new HttpError(400, 'O "id" deve ser um inteiro maior que 0.');
  }
  const produto = await buscarNaApi(`/products/${id}`);
  res.status(200).json(mapearProduto(produto));
}));

// GET /api/produtos?categoria=beauty&nome=...&ordenar=preco&ordem=desc&page=1&limit=10
router.get('/produtos', tratar(async (req, res) => {
  const params = validarParametros(req.query);
  const categoria = req.query.categoria ? String(req.query.categoria).trim() : undefined;
  const nome = req.query.nome ? String(req.query.nome).trim() : undefined;

  const resultado = await consultarProdutos({ ...params, categoria, nome });

  if (resultado.paginacao.totalItens === 0) {
    return res.status(404).json({ mensagem: 'Nenhum produto encontrado com os filtros informados.', ...resultado });
  }
  res.status(200).json(resultado);
}));


// Aplicação
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'))); // frontend
app.use('/api', router);

// Rota inexistente
app.use((req, res) => {
  res.status(404).json({ erro: 'Rota não encontrada.', rota: req.originalUrl });
});

// Tratamento global de erros
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ erro: 'Erro interno do servidor.' });
});

app.listen(PORT, () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
});
