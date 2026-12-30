import { Card, Illustration } from '../../ui';
import '../../sales/styles/sales.css';
import { useSession } from '../frame/context';
import { Frame, type SectionProps } from '../frame/Frame';
import { NewerLook } from '../frame/NewerLook';
import './list-views.css';
import { ListEditor } from './ListEditor';
import { Lists } from './Lists';

/** `rest`: nothing, `[object]` or `[object, name]`. */
export default function ListViews({ rest }: SectionProps) {
  const { objects } = useSession();
  const [name, list] = rest;
  if (!name) return <Lists object={null} />;
  const object = objects.find((o) => o.name === name);
  if (!object) return <Frame section="list-views"><Card><Illustration picture="none" title="There is no such object.">Choose List Views at the left to see them all.</Illustration></Card></Frame>;
  if (!list) return <Lists object={name} />;
  return <Frame section="list-views"><NewerLook><ListEditor key={`${name} ${list}`} object={object} name={list} /></NewerLook></Frame>;
}
