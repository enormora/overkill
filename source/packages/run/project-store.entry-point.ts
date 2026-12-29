import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export { createProjectStoreAccess } from '../../run/project-store.ts';
export { createNodeStorageAdmission, type StorageAdmission } from '../../run/storage-admission.ts';
