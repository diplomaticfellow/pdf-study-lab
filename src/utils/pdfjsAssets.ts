export interface PDFJSAssetUrls {
  cMapUrl: string;
  standardFontDataUrl: string;
  wasmUrl: string;
  iccUrl: string;
}

export function getLocalPDFJSAssetUrls(baseUrl: string = document.baseURI): PDFJSAssetUrls {
  const root = new URL("pdfjs/", baseUrl);
  return {
    cMapUrl: new URL("cmaps/", root).toString(),
    standardFontDataUrl: new URL("standard_fonts/", root).toString(),
    wasmUrl: new URL("wasm/", root).toString(),
    iccUrl: new URL("iccs/", root).toString()
  };
}
