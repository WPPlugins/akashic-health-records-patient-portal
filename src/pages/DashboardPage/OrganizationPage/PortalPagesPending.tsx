import PatientPagesDoor from "./PatientPagesDoor";

type PortalPagesPendingProps = {
  onOpen: () => void;
};

const PortalPagesPending = ({ onOpen }: PortalPagesPendingProps) => (
  <section className="ak-card ak-card--panel ak-card--rule practice-setup" aria-label="Practice setup">
    <div className="ak-card__title">
      Finish setting up your portal pages
    </div>
    <div className="practice-setup__steps">
      <PatientPagesDoor pagesReady={false} onOpen={onOpen} />
    </div>
  </section>
);

export default PortalPagesPending;
