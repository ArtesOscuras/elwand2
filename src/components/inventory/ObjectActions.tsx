import { createContext, useContext } from 'react';
import { Link2, Pencil } from 'lucide-react';
import { Button } from '../ui/primitives';

export const ObjectActionsContext = createContext<{
  addConnection: () => void;
  editObject: () => void;
  canEdit: boolean;
} | null>(null);

export function ObjectActionButtons() {
  const actions = useContext(ObjectActionsContext);
  if (!actions) return null;
  return (
    <div className="object-actions">
      {actions.canEdit ? (
        <Button size="sm" onClick={actions.editObject}>
          <Pencil size={12} /> edit
        </Button>
      ) : null}
      <Button size="sm" onClick={actions.addConnection}>
        <Link2 size={12} /> connection
      </Button>
    </div>
  );
}
