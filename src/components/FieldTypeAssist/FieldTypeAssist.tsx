import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/wp-modal-shim';
import { Spinner } from '../ui/spinner';
import { Item, ItemGroup } from '../ui/item-group';
import { Flex, FlexItem, FlexBlock } from '../ui/flex';
import { Text } from '../ui/text';
import { useFieldTypeSuggestionService, FieldTypeMatch } from '../../services/FieldTypeSuggestionService';

interface FieldTypeAssistProps {
  fieldLabel: string;
  onAccept: (match: FieldTypeMatch) => void;
  onClose: () => void;
}

type AssistState = 'loading' | 'suggestion' | 'clarify' | 'unavailable';

// Suggestion only, never auto-applied: nothing writes to the form until onAccept fires from
// an explicit click. Model input is the field label alone - never a patient answer.
const FieldTypeAssist: React.FC<FieldTypeAssistProps> = ({ fieldLabel, onAccept, onClose }) => {
  const { suggestFieldType } = useFieldTypeSuggestionService();
  const [state, setState] = useState<AssistState>('loading');
  const [matches, setMatches] = useState<FieldTypeMatch[]>([]);

  useEffect(() => {
    let cancelled = false;
    suggestFieldType(fieldLabel).then((result) => {
      if (cancelled) return;
      setMatches(result);
      if (result.length === 0) setState('unavailable');
      else if (result.length === 1 || result[0].confidence >= 0.75) setState('suggestion');
      else setState('clarify');
    });
    return () => { cancelled = true; };
  }, [fieldLabel, suggestFieldType]);

  return (
    <Modal title="Field assistant" onRequestClose={onClose}>
      {state === 'loading' && (
        <Flex justify="center" style={{ margin: 16 }}>
          <Spinner/>
        </Flex>
      )}
      {state === 'unavailable' && (
        <>
          <Text variant="muted">
            No LOINC match found for &quot;{fieldLabel}&quot;. Choose the field type manually.
          </Text>
          <Flex justify="flex-end" style={{ marginTop: 16 }}>
            <button type="button" className="btn btn-blue" onClick={onClose}>
              Choose manually instead
            </button>
          </Flex>
        </>
      )}
      {(state === 'suggestion' || state === 'clarify') && (
        <>
          <Text variant="muted">
            {state === 'clarify'
              ? 'Which of these matches "' + fieldLabel + '"?'
              : 'Suggested standard definition - review before adding'}
          </Text>
          <ItemGroup isBordered isSeparated isRounded style={{ marginTop: 12 }}>
            {matches.map((match) => (
              <Item key={match.code}>
                <Flex justify="space-between" align="center">
                  <FlexBlock>
                    {/* Paragraphs, not the default span: inline, the three ran together as one line. */}
                    <Text as="p" weight={600}>{match.display} - LOINC {match.code}</Text>
                    <Text as="p" variant="muted">{match.rationale}</Text>
                    {match.answerType && (
                      <Text as="p" variant="muted">
                        Answer: {match.answerType}{match.unit ? ' - ' + match.unit : ''}
                      </Text>
                    )}
                  </FlexBlock>
                  <FlexItem>
                    <button type="button" className="btn btn-blue-ghost" onClick={() => onAccept(match)}>
                      Use this
                    </button>
                  </FlexItem>
                </Flex>
              </Item>
            ))}
          </ItemGroup>
          <Flex justify="flex-end" style={{ marginTop: 16 }}>
            <button type="button" className="btn btn-blue" onClick={onClose}>
              Choose manually instead
            </button>
          </Flex>
        </>
      )}
    </Modal>
  );
};

export default FieldTypeAssist;
