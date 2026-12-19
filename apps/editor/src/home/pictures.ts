/** Pictures of the start page. `README.md` beside them says how they are made. */
import carScene from './pictures/car.webp';
import driverAssistance from './pictures/driver-assistance.webp';
import sample from './pictures/drive-demo.webp';

export const SAMPLE_PICTURE = sample;

/** By id of `LIBRARY_SCENES`. */
export const LIBRARY_PICTURES: Readonly<Record<string, string>> = {
  'driver-assistance': driverAssistance,
  car: carScene,
};

const templatePictures = import.meta.glob<string>('./pictures/templates/*.webp', {
  eager: true,
  import: 'default',
});

/** By template id: the start screen of every starter template and lesson. */
export const TEMPLATE_PICTURES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(templatePictures).map(([path, url]) => [
    path.slice(path.lastIndexOf('/') + 1, -'.webp'.length),
    url,
  ]),
);
