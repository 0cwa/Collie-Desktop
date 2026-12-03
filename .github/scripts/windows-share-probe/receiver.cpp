// SPDX-License-Identifier: AGPL-3.0-only
// Offline receiving app registered for Windows' StorageItems share contract.
#include <winrt/Windows.ApplicationModel.h>
#include <winrt/Windows.ApplicationModel.Activation.h>
#include <winrt/Windows.ApplicationModel.DataTransfer.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.ApplicationModel.DataTransfer.ShareTarget.h>
#include <winrt/Windows.Security.Cryptography.h>
#include <winrt/Windows.Security.Cryptography.Core.h>
#include <winrt/Windows.Storage.h>
#include <winrt/Windows.Storage.Streams.h>

#include <filesystem>
#include <fstream>

using namespace winrt;
using namespace Windows::ApplicationModel;
using namespace Windows::ApplicationModel::Activation;
using namespace Windows::ApplicationModel::DataTransfer;
using namespace Windows::Security::Cryptography;
using namespace Windows::Security::Cryptography::Core;
using namespace Windows::Storage;

int main() {
    init_apartment(apartment_type::multi_threaded);
    auto path = std::filesystem::path(ApplicationData::Current().LocalFolder().Path().c_str());
    std::ofstream result(path / L"receipt.txt", std::ios::trunc);
    try {
        auto activation = AppInstance::GetActivatedEventArgs().try_as<ShareTargetActivatedEventArgs>();
        if (!activation) {
            result << "unexpected activation\n";
            return 2;
        }
        auto operation = activation.ShareOperation();
        operation.ReportStarted();
        try {
            auto files = operation.Data().GetStorageItemsAsync().get();
            auto sha256 = HashAlgorithmProvider::OpenAlgorithm(HashAlgorithmNames::Sha256());
            for (auto const& item : files) {
                auto file = item.as<StorageFile>();
                auto data = FileIO::ReadBufferAsync(file).get();
                result << to_string(file.Name()) << '\t' << to_string(file.ContentType())
                       << '\t' << data.Length() << '\t'
                       << to_string(CryptographicBuffer::EncodeToHexString(sha256.HashData(data)))
                       << '\n';
            }
            result << "completed\n" << std::flush;
            operation.ReportCompleted();
        } catch (hresult_error const& error) {
            operation.ReportError(error.message());
            throw;
        }
    } catch (hresult_error const& error) {
        result << to_string(error.message()) << '\n' << std::flush;
        return 1;
    }
    return 0;
}
