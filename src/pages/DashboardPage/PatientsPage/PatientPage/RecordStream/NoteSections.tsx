const SOAP_HEADING = /^(subjective|objective|assessment|plan)\s*:?$/i;

type Section = { heading?: string; lines: string[] };

/** Splits a note on lines that are only a SOAP heading; any other note stays one untitled section. */
export function noteSections(text: string): Section[] {
    const sections: Section[] = [{ lines: [] }];
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        const heading = SOAP_HEADING.exec(line);
        if (heading) sections.push({ heading: heading[1][0].toUpperCase() + heading[1].slice(1).toLowerCase(), lines: [] });
        else if (line) sections[sections.length - 1].lines.push(line);
    }
    return sections.filter((section) => section.heading || section.lines.length > 0);
}

export default function NoteSections({ text }: { text: string }) {
    return (
        <>
            {noteSections(text).map((section, index) => (
                <div key={index} className="ahr-rs-note-section">
                    {section.heading && <h4 className="ahr-rs-note-head">{section.heading}</h4>}
                    {section.lines.map((line, at) => <p key={at} className="ahr-rs-note-line">{line}</p>)}
                </div>
            ))}
        </>
    );
}
