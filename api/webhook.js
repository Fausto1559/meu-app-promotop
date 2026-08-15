import { google } from 'googleapis';

export default async function handler(req, res) {
  // 1. Validação obrigatória do Webhook exigida pelo Facebook Developers
  if (req.method === 'GET') {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && token === process.env.FB_VERIFY_TOKEN) {
      return res.status(200).send(challenge);
    }
    return res.status(403).json({ error: 'Token de verificação inválido.' });
  }

  // 2. Processamento do Post Recebido do Facebook (Método POST)
  if (req.method === 'POST') {
    try {
      const entry = req.body.entry?.[0];
      const change = entry?.changes?.[0]?.value;

      // Interrompe se não for uma publicação de post com texto
      if (!change || change.item !== 'status' || !change.message) {
        return res.status(200).json({ status: 'Ignorado: Não é um post com legenda.' });
      }

      const legendaPost = change.message;

      // Expressão regular para encontrar o código do cliente (Ex: #PROMOTOP123)
      const regexCodigo = /#PROMOTOP\d+/i;
      const match = legendaPost.match(regexCodigo);

      if (!match) {
        return res.status(200).json({ status: 'Ignorado: Nenhuma tag encontrada na legenda.' });
      }

      const codigoExtraido = match[0].toUpperCase();

      // 3. Autenticação e Consulta na Planilha do Google Sheets
      const auth = new google.auth.JWT(
        process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
        null,
        process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        ['https://googleapis.com']
      );

      const sheets = google.sheets({ version: 'v4', auth });
      const responseSheets = await sheets.spreadsheets.values.get({
        spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
        range: 'Página1!A:C', // Coluna A: Código, Coluna B: Nome, Coluna C: Telefone
      });

      const linhas = responseSheets.data.values;
      if (!linhas || linhas.length === 0) {
        return res.status(404).json({ error: 'Planilha vazia ou ilegível.' });
      }

      // Procura a linha que contém o código do cliente publicado
      let clienteEncontrado = null;
      for (const linha of linhas) {
        if (linha[0] && linha[0].toUpperCase() === codigoExtraido) {
          clienteEncontrado = {
            nome: linha[1],
            telefone: linha[2]
          };
          break;
        }
      }

      if (!clienteEncontrado) {
        return res.status(404).json({ error: `Cliente com o código ${codigoExtraido} não localizado na planilha.` });
      }

      // 4. Envio do WhatsApp via Requisição HTTP HTTP para a Z-API
      const urlZAPI = `https://z-api.io{process.env.ZAPI_INSTANCE_ID}/token/${process.env.ZAPI_TOKEN}/send-text`;
      
      const payloadZAPI = {
        phone: clienteEncontrado.telefone,
        message: `Olá, ${clienteEncontrado.nome}! O seu post comercial com o identificador ${codigoExtraido} já foi publicado com sucesso na página PromoTop.`
      };

      const respostaEnvio = await fetch(urlZAPI, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payloadZAPI)
      });

      if (!respostaEnvio.ok) {
        throw new Error('Falha na resposta HTTP da Z-API.');
      }

      return res.status(200).json({ status: 'Sucesso', mensagem: 'Notificação enviada ao cliente.' });

    } catch (erro) {
      console.error('Erro interno na execução:', erro.message);
      return res.status(500).json({ error: 'Erro interno no processamento do webhook.' });
    }
  }

  return res.status(405).json({ error: 'Método HTTP não permitido.' });
}
