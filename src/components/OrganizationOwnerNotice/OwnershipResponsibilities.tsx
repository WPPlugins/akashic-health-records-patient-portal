export const OwnershipResponsibilities = ({ accepting = false }: { accepting?: boolean }) => (
    <p className="mt-2 text-sm text-muted-foreground">
        {accepting
            ? 'Accepting gives you Admin access and keeps your other roles. '
                + 'You manage the practice\'s subscription and Business Associate Agreement (BAA). '
                + 'You cannot be removed from the practice while you are the owner.'
            : 'Accepting gives this person Admin access and keeps their other roles. '
                + 'They manage the practice\'s subscription and Business Associate Agreement (BAA). '
                + 'They cannot be removed from the practice while they are the owner.'}
    </p>
);
