import BookingRulesPanel from "./BookingRulesPanel";
import SmsRegistrationSection from "./SmsRegistrationSection";

// admin-v2 "Booking rules", with text-message carrier registration below it: reminders go by text
// only once the carrier has approved the practice.
const BookingAndRemindersPage = ({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) => (
  <div className="space-y-8">
    <BookingRulesPanel onDirtyChange={onDirtyChange} />
    <div className="border-t pt-6">
      <SmsRegistrationSection />
    </div>
  </div>
);

export default BookingAndRemindersPage;
