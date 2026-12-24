// The QR encoder inside pdfmake has no typings of its own.
declare module 'pdfmake/js/qrEnc.js' {
  const encoder: { measure(node: { qr: string; eccLevel?: 'L' | 'M' | 'Q' | 'H' }): { _canvas: { x: number; y: number; w: number; h: number }[] } };
  export default encoder;
}
