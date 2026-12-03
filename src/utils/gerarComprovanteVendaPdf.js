import { jsPDF } from 'jspdf';

const LABELS_PAGAMENTO = {
  cartao: 'Cartão',
  boleto: 'Boleto',
  pix: 'PIX',
};

const formatarMoeda = (valor = 0) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(valor) || 0);

const formatarData = (data) => {
  if (!data) return new Date().toLocaleDateString('pt-BR');
  if (typeof data?.toDate === 'function') {
    return data.toDate().toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  const d = new Date(data);
  return Number.isNaN(d.getTime()) ? new Date().toLocaleDateString('pt-BR') : d.toLocaleDateString('pt-BR');
};

export function gerarComprovanteVendaPdf(negocio = {}, nomeEmpresa = 'Nexus Hub') {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 16;
  const contentWidth = pageWidth - margin * 2;
  let y = 18;

  // Cabeçalho
  doc.setFillColor(16, 185, 129); // emerald-500
  doc.rect(margin, y, contentWidth, 18, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('COMPROVANTE DE VENDA / NEGÓCIO', margin + 5, y + 8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`${nomeEmpresa} • Emitido em ${new Date().toLocaleString('pt-BR')}`, margin + 5, y + 14);

  y += 26;

  // Dados gerais do negócio
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Dados do Negócio', margin, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const linhasNegocio = [
    `Título: ${negocio.titulo || 'Negócio'}`,
    `Data: ${formatarData(negocio.dataCriacao)}`,
    `Etapa / Status: ${negocio.status || '—'}`,
    `Responsável: ${negocio.responsavelNome || '—'}`,
  ];

  linhasNegocio.forEach((linha) => {
    doc.text(linha, margin, y);
    y += 5.5;
  });

  y += 3;
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 7;

  // Dados do cliente
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Cliente / Contato', margin, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Nome: ${negocio.contato || '—'}`, margin, y);
  y += 5.5;
  if (negocio.telefone) {
    doc.text(`Telefone: ${negocio.telefone}`, margin, y);
    y += 5.5;
  }
  if (negocio.email) {
    doc.text(`E-mail: ${negocio.email}`, margin, y);
    y += 5.5;
  }

  y += 3;
  doc.line(margin, y, pageWidth - margin, y);
  y += 7;

  // Itens / Produtos / Serviços
  const itens =
    Array.isArray(negocio.pedidos) && negocio.pedidos.length > 0
      ? negocio.pedidos
      : Array.isArray(negocio.produtos)
        ? negocio.produtos
        : [];

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Produtos / Serviços', margin, y);
  y += 6;

  if (itens.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Nenhum item detalhado vinculado.', margin, y);
    y += 7;
  } else {
    // Cabeçalho da tabela
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y - 4, contentWidth, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    doc.text('Item', margin + 2, y);
    doc.text('Qtd.', margin + 105, y);
    doc.text('Unitário', margin + 125, y);
    doc.text('Subtotal', pageWidth - margin - 2, y, { align: 'right' });
    y += 6;

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    itens.forEach((item) => {
      const nome = String(item.produto || item.nome || 'Item');
      const qtd = Number(item.quantidade) || 1;
      const unit = Number(item.valorUnitario ?? item.preco ?? 0);
      const sub = Number(item.subtotal ?? qtd * unit);

      const nomeQuebrado = doc.splitTextToSize(nome, 98);
      doc.text(nomeQuebrado, margin + 2, y);
      doc.text(String(qtd), margin + 105, y);
      doc.text(formatarMoeda(unit), margin + 125, y);
      doc.text(formatarMoeda(sub), pageWidth - margin - 2, y, { align: 'right' });
      y += Math.max(6, nomeQuebrado.length * 5);
    });
  }

  y += 4;
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 8;

  // Pagamento e Resumo Financeiro
  const forma = String(negocio.formaPagamento || 'cartao').toLowerCase();
  const formaLabel = LABELS_PAGAMENTO[forma] || negocio.formaPagamento || 'Cartão';
  const valorFinal = Number(negocio.valor) || 0;
  const valorDesconto = forma === 'pix' ? Number(negocio.valorDesconto) || 0 : 0;
  const valorBruto = Number(negocio.valorBruto) || valorFinal + valorDesconto;
  const percentual = forma === 'pix' ? Number(negocio.descontoPixPercentual) || 0 : 0;

  doc.setFillColor(248, 250, 252);
  doc.rect(margin, y - 4, contentWidth, forma === 'pix' && valorDesconto > 0 ? 32 : 22, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Forma de Pagamento: ${formaLabel}`, margin + 4, y + 2);
  y += 8;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Valor Bruto: ${formatarMoeda(valorBruto)}`, margin + 4, y);
  y += 6;

  if (forma === 'pix' && valorDesconto > 0) {
    doc.setTextColor(5, 150, 105);
    doc.text(
      `Desconto PIX (${percentual}%): - ${formatarMoeda(valorDesconto)}`,
      margin + 4,
      y
    );
    y += 6;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(`Total Final: ${formatarMoeda(valorFinal)}`, margin + 4, y + 1);
  y += 12;

  if (negocio.observacoes) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('Observações:', margin, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    const obsLinhas = doc.splitTextToSize(String(negocio.observacoes), contentWidth);
    doc.text(obsLinhas, margin, y);
  }

  const slug = String(negocio.titulo || 'comprovante')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-|-$/g, '');

  doc.save(`comprovante-${slug || 'venda'}.pdf`);
}