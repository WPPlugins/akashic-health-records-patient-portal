// NOT re-exported from src/components/index.ts. That barrel is statically imported across the app,
// so adding this module to it would pull all three @cornerstonejs packages into the main bundle for
// every user, including the ones who never open imaging. The viewport is reached only through
// React.lazy - see ImagingStudyViewer.tsx and the bundleIsolation test.
export { DicomViewport, default } from './DicomViewport.tsx';
export type { DicomViewportProps } from './DicomViewport.tsx';
