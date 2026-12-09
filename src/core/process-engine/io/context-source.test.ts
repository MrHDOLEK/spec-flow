import { contextSourceContract } from './context-source.contract.ts';
import { MemoryContextSource } from './context-source.fixture.ts';

contextSourceContract('MemoryContextSource', async ({ pages, topics }) => new MemoryContextSource(pages, topics));
