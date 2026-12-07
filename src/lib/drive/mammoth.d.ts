declare module 'mammoth/mammoth.browser.min.js' {
  export interface MammothMessage {
    type: 'warning' | 'error';
    message: string;
    error?: unknown;
  }

  export interface MammothResult {
    value: string;
    messages: MammothMessage[];
  }

  export interface MammothBrowserInput {
    arrayBuffer: ArrayBuffer;
  }

  export interface MammothOptions {
    styleMap?: string | string[];
    includeEmbeddedStyleMap?: boolean;
    includeDefaultStyleMap?: boolean;
    ignoreEmptyParagraphs?: boolean;
    idPrefix?: string;
  }

  export interface MammothBrowserApi {
    convertToHtml(
      input: MammothBrowserInput,
      options?: MammothOptions,
    ): Promise<MammothResult>;
    extractRawText(input: MammothBrowserInput): Promise<MammothResult>;
  }

  const mammoth: MammothBrowserApi;
  export const convertToHtml: MammothBrowserApi['convertToHtml'];
  export const extractRawText: MammothBrowserApi['extractRawText'];
  export default mammoth;
}

declare module 'mammoth/mammoth.browser.js' {
  export * from 'mammoth/mammoth.browser.min.js';
  import mammoth from 'mammoth/mammoth.browser.min.js';
  export default mammoth;
}
