import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/wp-modal-shim';
import { Spinner } from '../ui/spinner';
import { Item, ItemGroup } from '../ui/item-group';
import { Flex, FlexItem, FlexBlock } from '../ui/flex';
import { Text } from '../ui/text';
import { useFieldTypeSuggestionService, FieldTypeMatch } from '../../services/FieldTypeSuggestionService';
import { standardQuestionLabel } from '../../utils/standardQuestionLabel';
import { ANSWER_TYPE_LABELS } from '../../pages/DashboardPage/QuestionnairesPage/QuestionnairePage/builderFields';

interface FieldTypeAssistProps {
  fieldLabel: string;
  typeChange?: (match: FieldTypeMatch) => { from: string; to: string } | undefined;
  onAccept: (match: FieldTypeMatch) => void;
  onClose: () => void;
}

type AssistState = 'loading' | 'suggestion' | 'clarify' | 'unavailable';

// Suggestion only, never auto-applied: nothing writes to the form until onAccept fires from
// an explicit click. Model input is the field label alone - never a patient answer.
const FieldTypeAssist: React.FC<FieldTypeAssistProps> = ({ fieldLabel, typeChange, onAccept, onClose }) => {
  const { suggestFieldType } = useFieldTypeSuggestionService();
  const [state, setState] = useState<AssistState>('loading');
  const [matches, setMatches] = useState<FieldTypeMatch[]>([]);
  const [pending, setPending] = useState<{ match: FieldTypeMatch; from: string; to: string } | null>(null);

  const choose = (match: FieldTypeMatch) => {
    const change = typeChange?.(match);
    if (change) setPending({ match, ...change });
    else onAccept(match);
  };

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
      {pending ? (
        <>
          <Text as="p" weight={600}>Change {pending.from} to {pending.to}?</Text>
          <Text as="p">That is the answer type for this suggested question.</Text>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button type="button" className="btn btn-blue-ghost" onClick={() => setPending(null)}>
              Back to suggestions
            </button>
            <button type="button" className="btn btn-blue" onClick={() => onAccept(pending.match)}>
              Change type and use question
            </button>
          </div>
        </>
      ) : null}
      {!pending && state === 'loading' && (
        <Flex justify="center" style={{ margin: 16 }}>
          <Spinner/>
        </Flex>
      )}
      {!pending && state === 'unavailable' && (
        <>
          <Text variant="muted">
            No standard question found for &quot;{fieldLabel}&quot;. Choose the field type manually.
          </Text>
          <Flex justify="flex-end" style={{ marginTop: 16 }}>
            <button type="button" className="btn btn-blue" onClick={onClose}>
              Choose manually instead
            </button>
          </Flex>
        </>
      )}
      {!pending && (state === 'suggestion' || state === 'clarify') && (
        <>
          <Text variant="muted">
            {state === 'clarify'
              ? 'Which of these matches "' + fieldLabel + '"?'
              : 'Suggested standard question - review before adding'}
          </Text>
          <ItemGroup isBordered isSeparated isRounded style={{ marginTop: 12 }}>
            {matches.map((match) => {
              const label = standardQuestionLabel(match.display);
              return (
              <Item key={match.code}>
                <Flex justify="space-between" align="center">
                  <FlexBlock>
                    {/* Paragraphs, not the default span: inline, the three ran together as one line. */}
                    <Text as="p" weight={600}>{label}</Text>
                    <details>
                      <summary>Code details</summary>
                      {label !== match.display && <p>{match.display}</p>}
                      <p>LOINC {match.code}</p>
                    </details>
                    <Text as="p" variant="muted">{match.rationale}</Text>
                    {match.answerType && (
                      <Text as="p" variant="muted">
                        Answer: {ANSWER_TYPE_LABELS[match.answerType] ?? match.answerType}{match.unit ? ' · ' + match.unit : ''}
                      </Text>
                    )}
                  </FlexBlock>
                  <FlexItem>
                    <button type="button" className="btn btn-blue-ghost" onClick={() => choose(match)}>
                      Use this
                    </button>
                  </FlexItem>
                </Flex>
              </Item>
              );
            })}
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
