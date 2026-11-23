import { AKASHIC_WEBSITE_URL, exitDemoToWebsite } from '../../services/demoExit';

const DemoExitLink = ({ children = 'Return to Akashic' }: { children?: string }) => (
    <a href={AKASHIC_WEBSITE_URL} className="ak-link" onClick={(event) => {
        event.preventDefault();
        exitDemoToWebsite();
    }}>{children}</a>
);

export default DemoExitLink;
