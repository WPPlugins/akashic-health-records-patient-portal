import { useCallback } from 'react';
import { environment } from '../environments/environment.ts';
import { useHttpService } from './HttpService.tsx';

export interface FieldTypeMatch {
  code: string;
  display: string;
  rationale: string;
  confidence: number;
  answerType?: string;
  unit?: string;
}

interface FieldTypeSuggestResponse {
  matches?: FieldTypeMatch[];
}

const API_URL = environment.apiUrl;

// Field label -> ranked LOINC matches (POST /R4/LOINC/suggest-field-type). Server fails
// open to { matches: [] } on error; client fails open too, so a manual fallback always exists.
export const useFieldTypeSuggestionService = () => {
  const { post } = useHttpService();

  const suggestFieldType = useCallback(async (fieldLabel: string): Promise<FieldTypeMatch[]> => {
    const label = fieldLabel.trim();
    if (!label) return [];
    try {
      const result = await post<FieldTypeSuggestResponse>(`${API_URL}/LOINC/suggest-field-type`, { fieldLabel: label });
      return Array.isArray(result?.matches) ? result.matches : [];
    } catch {
      return [];
    }
  }, [post]);

  return { suggestFieldType };
};
