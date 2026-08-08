import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';

import { EmptyState } from '@/components/primitives/EmptyState';

export default function NotFoundPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div className="mx-auto max-w-2xl px-4 py-16">
      <EmptyState
        title={t('errors.notFoundTitle')}
        body={t('errors.notFoundBody')}
        actionLabel={t('errors.boundaryHome')}
        onAction={() => void navigate('/')}
      />
    </div>
  );
}
