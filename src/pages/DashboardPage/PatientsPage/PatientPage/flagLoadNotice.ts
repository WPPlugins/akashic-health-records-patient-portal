import { resourceRefusedHeadline, RESOURCE_REFUSED_DETAIL } from '../../../../components/ui/resource-list-status';
import { HttpError } from '../../../../services/HttpService';

export const flagLoadNotice = (error: unknown): string =>
  error instanceof HttpError && error.status === 403
    ? `${resourceRefusedHeadline('flags')} ${RESOURCE_REFUSED_DETAIL}`
    : 'Could not load flags. Try again.';
