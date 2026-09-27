import {Database} from '@nozbe/watermelondb';
import SQLiteAdapter from '@nozbe/watermelondb/adapters/sqlite';
import {NativeModules} from 'react-native';
import schema from '../../src/database/schema';
import migrations from '../../src/database/migrations';
import * as models from '../../src/database/models';
export const database = new Database({
  adapter: new SQLiteAdapter({schema, migrations, dbName: `${NativeModules.DesktopPlatform.dataPath}/pocketpalai.db`, jsi: true}),
  modelClasses: Object.values(models),
});
