import manifest from '../../package.json';

const { apiContract } = manifest;
if (apiContract !== 1) throw new Error('The client supports application API contract v1.');

export const API_CONTRACT: number = apiContract;

export const applicationRestBase = (base: string): string =>
    base.replace(/\/R4$/, `/v${API_CONTRACT}/R4`);
