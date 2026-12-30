import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useNavigation } from '../nav/context';
import { Missing } from '../shell/routes';
import { usePageTitle } from '../shell/title';
import { ConvertWindow } from './ConvertWindow';

export function ConvertPage() {
  const id = new URLSearchParams(useLocation().search).get('id');
  const { links, go } = useNavigation();
  const setTitle = usePageTitle();
  useEffect(() => { setTitle({ title: 'Convert Lead', object: 'Lead' }); }, [setTitle]);
  return id ? <ConvertWindow leadId={id} onClose={() => go(links.record('Lead', id), { replace: true })} /> : <Missing />;
}
