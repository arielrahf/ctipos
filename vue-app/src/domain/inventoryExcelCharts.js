function excelColumnName(index) {
  let name = "";
  while (index >= 0) {
    name = String.fromCharCode(index % 26 + 65) + name;
    index = Math.floor(index / 26) - 1;
  }
  return name;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function createNativeBarChartXml(chartInfo) {
  const quotedSheet = `'${chartInfo.sheetName.replace(/'/g, "''")}'`;
  const categoryColumn = excelColumnName(chartInfo.sourceColumn);
  const inColumn = excelColumnName(chartInfo.sourceColumn + 1);
  const outColumn = excelColumnName(chartInfo.sourceColumn + 2);
  const thirdColumn = excelColumnName(chartInfo.sourceColumn + 3);
  const lastRow = chartInfo.items.length + 1;
  const categoriesFormula = `${quotedSheet}!$${categoryColumn}$2:$${categoryColumn}$${lastRow}`;

  const seriesXml = (name, valueColumn, color, index, values) => {
    const valueFormula = `${quotedSheet}!$${valueColumn}$2:$${valueColumn}$${lastRow}`;
    const points = values.map((value, pointIndex) =>
      `<c:pt idx="${pointIndex}"><c:v>${escapeXml(value)}</c:v></c:pt>`
    ).join("");
    const categoryPoints = chartInfo.items.map((item, pointIndex) =>
      `<c:pt idx="${pointIndex}"><c:v>${escapeXml(item.name)}</c:v></c:pt>`
    ).join("");
    return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/><c:tx><c:strRef><c:f>${quotedSheet}!$${valueColumn}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escapeXml(name)}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/><c:dLbls><c:numFmt formatCode="#,##0.##" sourceLinked="0"/><c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showLeaderLines val="0"/></c:dLbls><c:cat><c:strRef><c:f>${categoriesFormula}</c:f><c:strCache><c:ptCount val="${chartInfo.items.length}"/>${categoryPoints}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${valueFormula}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${chartInfo.items.length}"/>${points}</c:numCache></c:numRef></c:val></c:ser>`;
  };
  const chartTitle = `Pergerakan In, Out, dan ${chartInfo.thirdMetricLabel} per Barang`;
  const titleXml = `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr lang="id-ID" b="1" sz="1400"/><a:t>${escapeXml(chartTitle)}</a:t></a:r><a:endParaRPr lang="id-ID"/></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
  const series = [
    seriesXml("In", inColumn, "70AD47", 0, chartInfo.items.map(item => item.in)),
    seriesXml("Out", outColumn, "ED7D31", 1, chartInfo.items.map(item => item.out)),
    seriesXml(
      chartInfo.thirdMetricLabel,
      thirdColumn,
      "5B9BD5",
      2,
      chartInfo.items.map(item => item.spoiled)
    )
  ].join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:lang val="id-ID"/><c:chart>${titleXml}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/><c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="60"/><c:overlap val="0"/><c:axId val="123456"/><c:axId val="654321"/></c:barChart><c:catAx><c:axId val="123456"/><c:scaling><c:orientation val="maxMin"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="654321"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx><c:valAx><c:axId val="654321"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:majorGridlines><c:spPr><a:ln><a:solidFill><a:srgbClr val="D9E1F2"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:numFmt formatCode="#,##0.##" sourceLinked="0"/><c:crossAx val="123456"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/><c:layout/><c:overlay val="0"/></c:legend><c:plotVisOnly val="0"/><c:dispBlanksAs val="gap"/></c:chart><c:printSettings><c:headerFooter/><c:pageMargins b="0.75" l="0.7" r="0.7" t="0.75" header="0.3" footer="0.3"/><c:pageSetup/></c:printSettings></c:chartSpace>`;
}

function createNativeLineChartXml(chartInfo) {
  const categoryPoints = chartInfo.categories.map((value, index) =>
    `<c:pt idx="${index}"><c:v>${escapeXml(value)}</c:v></c:pt>`
  ).join("");
  const valuePoints = chartInfo.values
    .map((value, index) => Number.isFinite(value)
      ? `<c:pt idx="${index}"><c:v>${escapeXml(value)}</c:v></c:pt>`
      : "")
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:lang val="id-ID"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr lang="id-ID" b="1" sz="1400"/><a:t>Stok Akhir Harian - Barang Terpilih</a:t></a:r><a:endParaRPr lang="id-ID"/></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:plotArea><c:layout/><c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>Stok Akhir</c:v></c:tx><c:spPr><a:ln><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="5"/></c:marker><c:cat><c:strRef><c:f>${chartInfo.categoriesFormula}</c:f><c:strCache><c:ptCount val="${chartInfo.categories.length}"/>${categoryPoints}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${chartInfo.valuesFormula}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${chartInfo.values.length}"/>${valuePoints}</c:numCache></c:numRef></c:val><c:smooth val="0"/></c:ser><c:marker val="1"/><c:axId val="223456"/><c:axId val="654321"/></c:lineChart><c:catAx><c:axId val="223456"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="654321"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx><c:valAx><c:axId val="654321"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln><a:solidFill><a:srgbClr val="D9E1F2"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:numFmt formatCode="#,##0.##" sourceLinked="0"/><c:crossAx val="223456"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:printSettings><c:headerFooter/><c:pageMargins b="0.75" l="0.7" r="0.7" t="0.75" header="0.3" footer="0.3"/><c:pageSetup/></c:printSettings></c:chartSpace>`;
}

function createExcelDrawingXml(charts) {
  const anchors = charts.map((chart, index) => {
    const fromColumn = chart.fromColumn ?? chart.chartStartColumn;
    const fromRow = chart.fromRow ?? 0;
    const toColumn = chart.toColumn ?? fromColumn + 20;
    const toRow = chart.toRow ?? Math.max(20, chart.items.length + 6);
    const name = chart.kind === "line"
      ? "Stok Akhir Harian"
      : "Pergerakan Inventory";
    return `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${fromColumn}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${fromRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${toColumn}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${toRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${index + 2}" name="${name}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${chart.relationshipId}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${anchors}</xdr:wsDr>`;
}

function appendRelationship(xml, relationship) {
  if (!xml.includes("</Relationships>")) {
    throw new Error("Struktur relasi workbook tidak valid.");
  }
  return xml.replace("</Relationships>", `${relationship}</Relationships>`);
}

export async function injectNativeCharts(buffer, charts) {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(buffer);
  const contentTypesFile = zip.file("[Content_Types].xml");
  if (!contentTypesFile) {
    throw new Error("Struktur workbook ExcelJS tidak sesuai untuk menyisipkan chart.");
  }
  let contentTypesXml = await contentTypesFile.async("string");
  const chartsBySheet = new Map();
  for (const chart of charts) {
    if (!chartsBySheet.has(chart.sheetId)) chartsBySheet.set(chart.sheetId, []);
    chartsBySheet.get(chart.sheetId).push(chart);
  }

  let chartId = 0;
  let drawingId = 0;
  for (const [sheetId, sheetCharts] of chartsBySheet) {
    drawingId += 1;
    const sheetPath = `xl/worksheets/sheet${sheetId}.xml`;
    const worksheetFile = zip.file(sheetPath);
    if (!worksheetFile) throw new Error(`Worksheet ${sheetId} tidak ditemukan.`);

    let worksheetXml = await worksheetFile.async("string");
    if (!worksheetXml.includes("</worksheet>")) {
      throw new Error("Elemen worksheet Excel tidak ditemukan.");
    }
    if (!worksheetXml.includes("xmlns:r=")) {
      worksheetXml = worksheetXml.replace(
        "<worksheet ",
        '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      );
    }
    if (worksheetXml.includes("<drawing ")) {
      throw new Error("Worksheet sudah memiliki drawing yang tidak didukung.");
    }

    const worksheetRelsPath = `xl/worksheets/_rels/sheet${sheetId}.xml.rels`;
    const existingWorksheetRels = zip.file(worksheetRelsPath);
    let worksheetRelsXml = existingWorksheetRels
      ? await existingWorksheetRels.async("string")
      : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    const relationshipIds = [...worksheetRelsXml.matchAll(/Id="rId(\d+)"/g)]
      .map(match => Number(match[1]));
    const worksheetDrawingId = `rId${Math.max(0, ...relationshipIds) + 1}`;
    const drawingPath = `xl/drawings/drawing${drawingId}.xml`;
    worksheetXml = worksheetXml.replace(
      "</worksheet>",
      `<drawing r:id="${worksheetDrawingId}"/></worksheet>`
    );
    worksheetRelsXml = appendRelationship(
      worksheetRelsXml,
      `<Relationship Id="${worksheetDrawingId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${drawingId}.xml"/>`
    );

    const drawingRelationships = [];
    const drawingCharts = [];
    for (const [index, chart] of sheetCharts.entries()) {
      chartId += 1;
      const relationshipId = `rId${index + 1}`;
      const chartPath = `xl/charts/chart${chartId}.xml`;
      const chartXml = chart.kind === "line"
        ? createNativeLineChartXml(chart)
        : createNativeBarChartXml(chart);
      zip.file(chartPath, chartXml);
      drawingRelationships.push(
        `<Relationship Id="${relationshipId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${chartId}.xml"/>`
      );
      drawingCharts.push({ ...chart, relationshipId });
      if (!contentTypesXml.includes(`PartName="/${chartPath}"`)) {
        contentTypesXml = contentTypesXml.replace(
          "</Types>",
          `<Override PartName="/${chartPath}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>`
        );
      }
    }

    if (!contentTypesXml.includes(`PartName="/${drawingPath}"`)) {
      contentTypesXml = contentTypesXml.replace(
        "</Types>",
        `<Override PartName="/${drawingPath}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`
      );
    }
    const drawingRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${drawingRelationships.join("")}</Relationships>`;
    zip.file(sheetPath, worksheetXml);
    zip.file(worksheetRelsPath, worksheetRelsXml);
    zip.file(drawingPath, createExcelDrawingXml(drawingCharts));
    zip.file(`xl/drawings/_rels/drawing${drawingId}.xml.rels`, drawingRelsXml);
  }

  zip.file("[Content_Types].xml", contentTypesXml);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
