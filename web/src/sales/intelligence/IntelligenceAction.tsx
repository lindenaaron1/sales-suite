import { useEffect } from 'react';
import { useNavigation } from '../nav/context';
import type { ActionWindowProps } from '../record/actions';

/** The button "Intelligence View" of a list opens a page instead of a window. */
export function IntelligenceAction({ object, onClose }: ActionWindowProps) {
  const { links, go } = useNavigation();
  useEffect(() => { onClose(); go(`${links.base}/o/${object}/pipelineInspection`); }, [object, onClose, go, links]);
  return null;
}
