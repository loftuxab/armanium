import { expect, test } from 'vitest';
import { repositoryPath } from './repository';

test('the repository is under the app base path', () => {
  expect(repositoryPath('http://host/')).toBe('/repository');
  expect(repositoryPath('http://host/client/')).toBe('/client/repository');
  expect(repositoryPath('http://host/a/b/')).toBe('/a/b/repository');
});
