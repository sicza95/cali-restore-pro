import { layerControl } from './layer-control';
import { Icon } from '../../../icon/Icon';
import type { IconProps } from '../../../icon/types';

export function LayerButton(props: {
  id: string;
  label: string;
  icon: IconProps['name'];
  disabled?: boolean;
  pressed?: boolean;
  expanded?: boolean;
  controls?: string;
  describedBy?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-control-id={layerControl(props.id)}
      aria-label={props.label}
      aria-pressed={props.pressed}
      aria-expanded={props.expanded}
      aria-controls={props.controls}
      aria-describedby={props.describedBy}
      title={props.label}
      disabled={props.disabled}
      onClick={() => props.onClick()}
    >
      <Icon name={props.icon} size={16} />
    </button>
  );
}
