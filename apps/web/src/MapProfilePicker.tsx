import { profileOptions, type MapProfile } from './mapProfiles';
import './mapProfiles.css';

export function MapProfilePicker({ profile, onChange, disabled }: {
  profile: MapProfile; onChange: (id: MapProfile) => void; disabled: boolean;
}) {
  const option = profileOptions.find(row => row.id === profile);
  return <label className="map-profile-picker" title={option?.description}>
    <span>Perfil do mapa</span>
    <select aria-label="Perfil do mapa" value={profile} disabled={disabled}
      onChange={event => onChange(event.target.value as MapProfile)}>
      {profileOptions.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
    </select>
  </label>;
}
