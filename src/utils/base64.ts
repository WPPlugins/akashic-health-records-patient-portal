export const base64ByteSize = (base64: string): number => {
    return base64.length * 0.75 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
}