import React from 'react';
import { Ratio } from 'fhir/r4';
import { shownUnit } from './plainUnit';

interface FhirRatioDisplayProps {
    ratio: Ratio | undefined | null;
    className?: string;
    emptyText?: string;
    separator?: string;
}

export const formatFhirRatio = (ratio: Ratio | undefined | null, separator: string = ' : '): string => {
    if (!ratio) {
        return '';
    }

    // A recorded zero is a value, so presence is the number itself, never its truthiness.
    const hasNumerator = typeof ratio.numerator?.value === 'number';
    const hasDenominator = typeof ratio.denominator?.value === 'number';
    const numerator = ratio.numerator?.value ?? '';
    const denominator = ratio.denominator?.value ?? '';
    const numeratorUnit = shownUnit(ratio.numerator);
    const denominatorUnit = shownUnit(ratio.denominator);

    if (!hasNumerator && !hasDenominator) {
        return '';
    }

    const numeratorStr = `${numerator}${numeratorUnit ? ` ${numeratorUnit}` : ''}`;
    const denominatorStr = `${denominator}${denominatorUnit ? ` ${denominatorUnit}` : ''}`;

    if (hasNumerator && hasDenominator) {
        return `${numeratorStr}${separator}${denominatorStr}`;
    }

    if (hasNumerator) {
        return numeratorStr;
    }

    if (hasDenominator) {
        return denominatorStr;
    }

    return '';
};

export const FhirRatioDisplay: React.FC<FhirRatioDisplayProps> = ({
                                                                      ratio,
                                                                      className,
                                                                      emptyText = '',
                                                                      separator = ' : '
                                                                  }) => {
    const formattedRatio = formatFhirRatio(ratio, separator);

    return (
        <span className={className}>{formattedRatio || emptyText || '-'}</span>
    );
};
