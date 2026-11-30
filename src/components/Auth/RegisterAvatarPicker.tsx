import React from 'react';
import Cropper from 'react-easy-crop';
import type { CropAreaPixels } from '../../core/avatarProfileImage';

/**
 * The optional profile photo on the sign-up form, and its cropper. The third thing
 * carved out of App.tsx, and the first one that could not be a self-contained
 * component.
 *
 * **Why a hook plus a component, instead of a component that owns its state like
 * the two password dialogs.** App's sign-up submit needs the result — it uploads
 * the cropped photo once the new account's session exists. If the component owned
 * the photo, App would need its own copy to read at submit time, and two copies of
 * one thing is how you get them disagreeing. The specific way that goes wrong here
 * is nasty: the component releases its photo when it unmounts, App's copy keeps
 * pointing at the released one, and someone who never picked a photo on their
 * next attempt gets "avatar upload failed" after signing up.
 *
 * So the state lives in `useRegisterAvatar`, which App calls, which means it lives
 * exactly as long as it always did. The submit reads `url` and `areaPixels` off
 * the hook. `RegisterAvatarPicker` is only markup, and App mounts it only on the
 * sign-up form, which is safe precisely because it holds nothing.
 *
 * Copy is still hardcoded English ("Profile photo (optional)", "Zoom"), carried
 * over verbatim like the other carves. It wants its own commit.
 */

type Point = { x: number; y: number };

export type RegisterAvatar = {
	/** In-memory `blob:` address of the picked photo, or null if none. */
	url: string | null;
	crop: Point;
	zoom: number;
	/** The crop in source-image pixels, which is what the upload needs. */
	areaPixels: CropAreaPixels | null;
	setCrop: (crop: Point) => void;
	setZoom: (zoom: number) => void;
	setAreaPixels: (area: CropAreaPixels | null) => void;
	selectFile: (file: File | null) => void;
};

export function useRegisterAvatar(isRegistering: boolean): RegisterAvatar {
	const [url, setUrl] = React.useState<string | null>(null);
	const [crop, setCrop] = React.useState<Point>({ x: 0, y: 0 });
	const [zoom, setZoom] = React.useState(1);
	const [areaPixels, setAreaPixels] = React.useState<CropAreaPixels | null>(null);

	React.useEffect(() => {
		// Switching away from registration should clear any staged avatar/crop state
		// so we don't accidentally upload a stale image on a later register attempt.
		if (!isRegistering) {
			setUrl(null);
			setAreaPixels(null);
		}
	}, [isRegistering]);

	React.useEffect(() => {
		// Prevent object URL leaks when the chosen avatar file changes or when the
		// component unmounts.
		return () => {
			if (url) URL.revokeObjectURL(url);
		};
	}, [url]);

	const selectFile = (file: File | null): void => {
		if (!file) {
			setUrl(null);
			setAreaPixels(null);
			return;
		}
		setUrl(URL.createObjectURL(file));
		setZoom(1);
		setCrop({ x: 0, y: 0 });
		setAreaPixels(null);
	};

	return { url, crop, zoom, areaPixels, setCrop, setZoom, setAreaPixels, selectFile };
}

type RegisterAvatarPickerProps = {
	avatar: RegisterAvatar;
	disabled: boolean;
};

export function RegisterAvatarPicker({ avatar, disabled }: RegisterAvatarPickerProps) {
	return (
		<div className="auth-avatar">
			<label className="auth-label">
				Profile photo (optional)
				<input
					type="file"
					accept="image/*"
					disabled={disabled}
					onChange={(e) => {
						const file = e.currentTarget.files && e.currentTarget.files[0] ? e.currentTarget.files[0] : null;
						avatar.selectFile(file);
					}}
				/>
			</label>
			{avatar.url ? (
				<div className="auth-avatar-crop">
					<div className="auth-avatar-cropper">
						<Cropper
							image={avatar.url}
							crop={avatar.crop}
							zoom={avatar.zoom}
							aspect={1}
							onCropChange={avatar.setCrop}
							onZoomChange={avatar.setZoom}
							onCropComplete={(_area, areaPixels) => {
								avatar.setAreaPixels({
									width: areaPixels.width,
									height: areaPixels.height,
									x: areaPixels.x,
									y: areaPixels.y,
								});
							}}
						/>
					</div>
					<label className="auth-avatar-zoom">
						Zoom
						<input
							type="range"
							min={1}
							max={3}
							step={0.1}
							value={avatar.zoom}
							onChange={(e) => avatar.setZoom(Number(e.target.value))}
							disabled={disabled}
						/>
					</label>
				</div>
			) : null}
		</div>
	);
}
