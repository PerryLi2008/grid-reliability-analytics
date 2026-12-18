import * as matchers from '@testing-library/jest-dom/matchers';
import { cleanup } from '@testing-library/react';
import { afterEach, expect } from 'vitest';

// Adds DOM assertions such as toBeInTheDocument() and toHaveClass().
expect.extend(matchers);
afterEach(cleanup);
